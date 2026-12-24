/**
 * Deployments: a contract to deploy is its bytecode and its constructor. Called with the
 * constructor's arguments, it gives a call without an address, `deployVault(token, cap)`, and
 * `Tx.send` sends it, `Tx.simulate` runs it, as they do any call.
 *
 * ```text
 * a plain one          a transaction with no `to`. The address follows from the sender and its nonce:
 *                      Deploy.deployed(receipt)
 * a deterministic one  a call to a factory that is at the same address on every chain. The address
 *                      follows from the salt, the bytecode and the arguments: Deploy.address(deployment)
 * ```
 */
import { Data, Effect, Predicate, Result } from "effect";
import * as Abi from "../abi/Abi.ts";
import { declared } from "../abi/json/item.ts";
import type { FromJson as ContractOf, FunctionOf } from "../abi/json/types.ts";
import { constructorOf, read, structsOf, texts } from "../abi/parse/signature.ts";
import type { CheckedWithConstructor, ConstructorIn, ParseAll } from "../abi/parse/types.ts";
import { refused } from "../abi/types/make.ts";
import * as Call from "../call/Call.ts";
import type * as Contract from "../contract/Contract.ts";
import * as Err from "../contract/Err.ts";
import type * as Fn from "../contract/Fn.ts";
import { Data as Bound, Write } from "../contract/internal/bound.ts";
import { define } from "../contract/internal/define.ts";
import { type Explain, type Found, Why } from "../contract/internal/error.ts";
import { type Definition, nothing, type Outputs, TypeId } from "../contract/internal/function.ts";
import { AbiError } from "../errors/AbiError.ts";
import type { ErrorOf, Values } from "../internal/abi.ts";
import { ask } from "../internal/ask.ts";
import type { Matching, Named, Unnamed } from "../internal/names.ts";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import { call as ethCall, simulateV1 } from "../rpc/namespaces/eth/execution.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type * as Transport from "../transport/service.ts";
import { transaction } from "../tx/simulate/outcome.ts";
import { outcome } from "../tx/simulate/simulateV1.ts";

/** Whether a constructor takes ether. */
type Payability = "payable" | "nonpayable";

/**
 * A contract to deploy: its bytecode and its constructor. Called with the constructor's arguments,
 * it gives a call: `deployVault(token, cap).pipe(Tx.send)`. `E` is the errors it reverts with, `F`
 * what its types of your own fail with (`Abi.mapOrFail`).
 */
export interface Deploy<
  Args extends ReadonlyArray<unknown>,
  E,
  M extends Payability = "nonpayable",
  F = never,
> {
  (...args: Args): Call.Creation<E, M, F>;
  /** The code that runs once, on the deployment. The arguments are put after it. */
  readonly bytecode: string;
  /** `constructor(address,uint256)` */
  readonly signature: string;
  readonly mutability: M;
}

// --- a contract to deploy -----------------------------------------------------

/** What a constructor declares: its inputs, its errors, and whether it takes ether. */
interface Constructor extends Pick<Definition, "inputs" | "errors"> {
  readonly mutability: Fn.Mutability;
}

/** The constructor of a contract that writes none: it takes nothing. */
const none: Constructor = { inputs: [], errors: [], mutability: "nonpayable" };

/** One that cannot be read: every use of it fails with `reason`. */
const failing = (reason: string): Constructor => ({ ...none, inputs: [refused(reason)] });

/** Why a text is no bytecode, when it is none. */
const reasonOf = (bytecode: unknown): string | undefined => {
  if (!Predicate.isString(bytecode)) return "The bytecode is a string of hex";
  if (!bytecode.startsWith("0x")) return "The bytecode starts with 0x: solc writes it without";
  if (bytecode === "0x") {
    return "The bytecode is empty: an interface or an abstract contract has none to deploy";
  }
  const at = bytecode.slice(2).search(/[^0-9a-f]/i);
  if (at !== -1) {
    const where = `at byte ${Math.floor(at / 2)}`;
    return bytecode[at + 2] === "_"
      ? `The bytecode has a library to link ${where}: the compiler puts its address there`
      : `The bytecode is not hex ${where}`;
  }
  return bytecode.length % 2 === 0 ? undefined : "The bytecode is not whole bytes of hex";
};

/** What a deployment returns, run as a call: the code the contract is left with. */
const code: Outputs = { ...nothing, decode: Result.succeed };

/**
 * The function a constructor is: what it is called by is not four bytes, it is the bytecode, and
 * its arguments follow as those of any function. So a deployment is encoded, read, planned and
 * simulated as a call is.
 */
const functionOf = (
  start: string,
  mutability: Fn.Mutability,
  definition: Pick<Definition, "inputs" | "errors" | "outputs">,
): Fn.Any =>
  Object.assign(define(mutability, "constructor", definition), { selector: start as Hex.Hex });

const deployOf = (bytecode: string, constructor: Constructor): Deploy<any, any, any, any> => {
  const reason = reasonOf(bytecode);
  const { inputs, errors } = reason === undefined ? constructor : failing(reason);
  const mutability = constructor.mutability === "payable" ? "payable" : "nonpayable";
  const fn = functionOf(bytecode, mutability, { inputs, errors, outputs: code });
  return Object.assign(
    (...args: ReadonlyArray<unknown>) =>
      new Write(undefined, Object.assign(new Bound(fn, args), { bytecode }), undefined) as never,
    { bytecode, signature: fn.signature, mutability } as const,
  );
};

/** The constructor an item of a JSON ABI declares, read as a function, and the errors beside it. */
const constructorIn = (item: unknown, errors: ReadonlyArray<Err.Any>): Constructor => {
  const declaration = Predicate.isObject(item)
    ? declared({ ...item, type: "function", name: "constructor", outputs: [] })
    : undefined;
  if (declaration?.kind !== "function") return { ...none, errors };
  // an item that cannot be read declares a function whose every use fails, and its input says why
  const fn = declaration.define(errors);
  return { inputs: fn[TypeId].inputs, errors, mutability: fn.mutability };
};

const isConstructor = (item: unknown): boolean =>
  Predicate.hasProperty(item, "type") && item.type === "constructor";

/** The errors the items of an ABI declare. */
const errorsIn = (items: ReadonlyArray<unknown>): ReadonlyArray<Err.Any> =>
  items.flatMap((item) => {
    const declaration = declared(item);
    return declaration?.kind === "error" ? [declaration.error] : [];
  });

/** The errors of a contract, as the failures of its constructor. */
type Failures<Definitions> = InstanceType<
  Extract<Contract.Errors<Definitions>[keyof Contract.Errors<Definitions>], Err.Any>
>;

/** What an item declares: nothing is a constructor that takes nothing. */
type Made<Item, E> = [Item] extends [never]
  ? Deploy<[], E>
  : FunctionOf<Item & { readonly name: "constructor" }, E> extends Fn.Fn<
        any,
        infer Args,
        any,
        any,
        infer M,
        infer F
      >
    ? Deploy<Args, E, M extends "payable" ? "payable" : "nonpayable", F>
    : never;

/** Of an ABI only known when the program runs: it takes any arguments. */
type Loose = Deploy<ReadonlyArray<unknown>, InstanceType<Err.Any>, Payability>;

/** The contract to deploy that a JSON ABI and its bytecode give: what {@link fromJson} returns. */
export type FromJson<Json extends ReadonlyArray<unknown>> = number extends Json["length"]
  ? Loose
  : Made<Extract<Json[number], { readonly type: "constructor" }>, Failures<ContractOf<Json>>>;

/** The contract to deploy that signatures and a bytecode give: what {@link parse} returns. */
export type Parsed<Signatures extends ReadonlyArray<string>> = string extends Signatures[number]
  ? Loose
  : Made<ConstructorIn<Signatures>, Failures<ParseAll<Signatures>>>;

/**
 * A contract to deploy, from the JSON ABI and the bytecode a compiler gives. It takes the
 * constructor's arguments, and reverts with any error of the ABI.
 *
 * Declared `as const`, the ABI types the arguments. `Abi.fromJson` of the same ABI is the contract
 * once it is there: it leaves the constructor out.
 *
 * A bytecode that is not one, with a library to link for example, fails where the deployment is
 * used, with an `AbiError`.
 */
export const fromJson = <const Json extends ReadonlyArray<unknown>>(
  abi: Json,
  bytecode: string,
): FromJson<Json> => {
  const items: ReadonlyArray<unknown> = Array.isArray(abi) ? abi : [];
  return deployOf(bytecode, constructorIn(items.find(isConstructor), errorsIn(items))) as never;
};

/**
 * A contract to deploy, from signatures: `constructor(address owner, uint256 cap) payable`, and
 * the errors it reverts with. The list is the one `Abi.parse` takes, structs included: what is
 * neither is left out. A list without a constructor is a contract that writes none.
 *
 * A signature that does not parse does not compile, and the message says why. When the program
 * runs, it gives a contract whose every deployment fails.
 */
export const parse = <const Signatures extends ReadonlyArray<string>>(
  signatures: CheckedWithConstructor<Signatures> extends Signatures
    ? Signatures
    : CheckedWithConstructor<Signatures>,
  bytecode: string,
): Parsed<Signatures> => {
  const list = texts(signatures);
  const structs = structsOf(list);
  const errors = errorsIn(
    list.flatMap((signature) => {
      const item = Result.getOrUndefined(read(signature, structs));
      return item?.type === "error" ? [item] : [];
    }),
  );
  const [written] = list.flatMap((signature) => constructorOf(signature, structs) ?? []);
  return deployOf(
    bytecode,
    written === undefined
      ? { ...none, errors }
      : Result.match(written, {
          onSuccess: (item) => constructorIn(item, errors),
          onFailure: failing,
        }),
  ) as never;
};

/**
 * A contract to deploy, by hand, as `Fn.nonpayable` defines a function: the types of the
 * constructor's arguments, and their names as a type argument, `Deploy.make<[owner: _]>()`.
 */
export const make: <Names extends ReadonlyArray<unknown> = Unnamed>() => <
  const Inputs extends ReadonlyArray<Abi.Type<any, any>>,
  const Errors extends ReadonlyArray<Err.Any> = readonly [],
  const Payable extends boolean = false,
>(
  bytecode: string,
  constructor: {
    readonly inputs: Inputs & Matching<Values<Inputs>, Names>;
    /** The custom errors the constructor can revert with. */
    readonly errors?: Errors;
    /** Whether the constructor takes ether. Default `false`. */
    readonly payable?: Payable;
  },
) => Deploy<
  Named<Values<Inputs>, Names>,
  InstanceType<Errors[number]>,
  Payable extends true ? "payable" : "nonpayable",
  ErrorOf<Inputs>
> = (() =>
  (
    bytecode: string,
    constructor: {
      readonly inputs: ReadonlyArray<Abi.Type<any, any>>;
      readonly errors?: ReadonlyArray<Err.Any>;
      readonly payable?: boolean;
    },
  ) =>
    deployOf(bytecode, {
      inputs: constructor.inputs,
      errors: constructor.errors ?? [],
      mutability: constructor.payable === true ? "payable" : "nonpayable",
    })) as never;

/**
 * The init code of a deployment: the bytecode, then the arguments. It is what the transaction
 * carries, and what CREATE2 hashes (`Address.fromCreate2`).
 */
export const initCode = <F>(
  deployment: Call.Creation<any, any, F>,
): Effect.Effect<Hex.Hex, AbiError | F> =>
  Effect.map(Call.encode(deployment as Call.Call<any, any, F>), ({ data }) => data);

// --- at an address known before -------------------------------------------------

/**
 * The factory of deterministic deployments, `0x4e59b44847b379578588920ca78fbf26c0b4956c`. It is a
 * contract of a few bytes that runs CREATE2 with the salt and the init code it is given, and
 * EIP-7997 makes it part of Ethereum. A chain that does not have it runs a call to it as a call to
 * an empty address: it succeeds, and deploys nothing. {@link find} tells.
 */
export const factory = "0x4e59b44847b379578588920ca78fbf26c0b4956c" as Address.Address;

/** How many characters of the factory's calldata are not init code: `0x` and the salt. */
const SALTED = 66;

/** Where the factory puts the contract of its calldata, a salt then an init code. */
const addressOf = (data: Hex.Hex): Effect.Effect<Address.Address> =>
  Hash.keccak256Hex(`0x${data.slice(SALTED)}`).pipe(
    Effect.flatMap((initCodeHash) =>
      Address.fromCreate2({
        from: factory,
        salt: data.slice(0, SALTED) as Hex.Hex,
        initCodeHash,
      }),
    ),
    // hex of the right size: an encoded deployment is nothing else
    Effect.orDie,
  );

/** Nothing is known of why. */
const silent: Found = {};

/**
 * Why the factory reverted, which it never says: it reverts with no data.
 *
 * ```text
 * eth_getCode(address)                there is code: the deployment was already made
 * otherwise, the init code run alone  eth_call from the factory, or eth_simulateV1 after the calls before it
 *   it reverts                        its revert data, which the factory hid
 *   it fails and does not revert      what the node says: a contract too large, for one
 *   it does not                       not known
 * ```
 */
const explain: Explain = Effect.fnUntraced(
  function* ({ from, call, before, block, stateOverride }) {
    if (call.to !== factory || call.data.length <= SALTED) return silent;
    const at = yield* addressOf(call.data);
    const again = before.some(({ to, data }) => to === factory && data === call.data);
    if (again || (yield* ask(getCode(at, block))) !== "0x") {
      return { reason: new AlreadyDeployed({ at }) };
    }
    // the factory pays for it with what it was sent, which it does not have here
    const { value } = call;
    const override =
      value === 0n
        ? stateOverride
        : { ...stateOverride, [factory]: { ...stateOverride?.[factory], balance: value } };
    const creation = transaction(factory, {
      to: undefined,
      data: `0x${call.data.slice(SALTED)}`,
      value,
    });
    if (before.length === 0) {
      return yield* ask(ethCall(creation, block, override)).pipe(
        Effect.as(silent),
        Effect.catchTag("RpcError", (cause) =>
          Effect.succeed(
            cause.reason._tag === "ExecutionReverted" ? { data: cause.reason.data } : { cause },
          ),
        ),
      );
    }
    const calls = [...before.map((each) => transaction(from, each)), creation];
    const blockStateCalls = [{ ...(override && { stateOverrides: override }), calls }];
    const [simulated] = yield* ask(simulateV1({ blockStateCalls }, block));
    const last = simulated?.calls.at(-1);
    return last && last.status !== "success" ? outcome(last) : silent;
  },
  // a node that cannot say leaves the reason unknown: the revert is what matters
  Effect.catch(() => Effect.succeed(silent)),
);

/**
 * A deterministic deployment reverted since its contract is there: the same bytecode, the same
 * arguments and the same salt were deployed before, by anyone. `at` is its address.
 *
 * The factory does not say so, it reverts with no data: the node is asked for the code there.
 */
export class AlreadyDeployed extends (Object.assign(
  Err.make("AlreadyDeployed", { at: Abi.address }),
  { [Why]: explain },
) as Err.Class<"AlreadyDeployed", { readonly at: typeof Abi.address }>) {
  override get message(): string {
    return `The contract is already at ${this.at}, deployed with the same bytecode, arguments and salt. Use it there, or change the salt to deploy another one`;
  }
}

/**
 * A deployment at an address known before it is sent, the same on every chain
 * ({@link deterministic}). It is a call like any other: it goes in a batch, takes `Tx.value`, and
 * `Tx.simulate` gives the address.
 */
export interface Deterministic<
  out E,
  out M extends Payability = "nonpayable",
  out F = never,
> extends Call.Write<Address.Address, E | AlreadyDeployed, M, F> {
  readonly data: Fn.Data<Address.Address, E | AlreadyDeployed, M, F> & {
    readonly bytecode: string;
    /** The 32 bytes that tell apart two deployments of the same code. */
    readonly salt: Hex.Hex;
  };
}

/** What the factory returns: the 20 bytes of the address, with no padding. */
const address20: Outputs = {
  ...nothing,
  decode: (data) =>
    data.length === 42
      ? Result.succeed(data.toLowerCase())
      : Result.fail(
          new AbiError({
            message: `The factory of deterministic deployments gave no address: this chain may not have it at ${factory}`,
          }),
        ),
};

/**
 * The same deployment through {@link factory}, with CREATE2: its address follows from the salt,
 * the bytecode and the arguments, and from nothing else. `msg.sender` in the constructor is then
 * the factory. A salt is 32 bytes, `Hash.keccak256Utf8("vault v1")`.
 */
export const deterministic =
  (salt: Hex.Hex) =>
  <E, M extends Payability, F>(deployment: Call.Creation<E, M, F>): Deterministic<E, M, F> => {
    const { fn, args, bytecode } = deployment.data;
    const { inputs, errors } = fn[TypeId];
    const salted = functionOf(`${salt}${bytecode.slice(2)}`, fn.mutability, {
      inputs: /^0x[0-9a-f]{64}$/i.test(salt)
        ? inputs
        : [refused(`A salt is 32 bytes of hex, not ${salt}`)],
      errors: [...errors, AlreadyDeployed],
      outputs: address20,
    });
    const data = Object.assign(new Bound(salted, args), { bytecode, salt });
    return new Write(factory, data, deployment.value) as never;
  };

/** Where a deterministic deployment puts its contract, whether it is there or not. No request. */
export const address = <F>(
  deployment: Deterministic<any, any, F>,
): Effect.Effect<Address.Address, AbiError | F> =>
  Effect.flatMap(Call.encode<F>(deployment), ({ data }) => addressOf(data));

// --- once it is there -------------------------------------------------------------

/** There is no contract to give the address of. */
export class NotDeployed extends Data.TaggedError("NotDeployed")<{
  /** Where there is no code, for a deterministic deployment. */
  readonly at?: Address.Address;
  /** The receipt that names no contract. */
  readonly receipt?: Receipt.Receipt;
  readonly message: string;
}> {}

/**
 * The contract a transaction deployed, as its receipt says. A transaction that called something,
 * the factory of a deterministic deployment included, names none: `NotDeployed`.
 */
export const deployed = (receipt: Receipt.Receipt): Effect.Effect<Address.Address, NotDeployed> => {
  const { contractAddress, status, transactionHash } = receipt;
  // a node names the address of a deployment that reverted too, and nothing is there
  if (status === "reverted") {
    const message = `The transaction ${transactionHash} reverted: it deployed no contract`;
    return Effect.fail(new NotDeployed({ receipt, message }));
  }
  if (contractAddress) return Effect.succeed(contractAddress);
  const message = `The transaction ${transactionHash} names no contract it deployed. Deploy.find gives the one of a deterministic deployment`;
  return Effect.fail(new NotDeployed({ receipt, message }));
};

/**
 * The contract of a deterministic deployment, where there is code at its address, and
 * `NotDeployed` where there is none: before it is sent, or on a chain without the factory.
 *
 * ```text
 * service   Transport
 * RPC       eth_getCode
 * ```
 */
export const find: <F>(
  deployment: Deterministic<any, any, F>,
) => Effect.Effect<
  Address.Address,
  NotDeployed | AbiError | F | Transport.Error,
  Transport.Transport
> = Effect.fnUntraced(function* (deployment: Deterministic<any, any, any>) {
  const at = yield* address(deployment);
  if ((yield* ask(getCode(at))) !== "0x") return at;
  const message = `There is no contract at ${at}: it was not deployed on this chain, or the chain does not have the factory ${factory}`;
  return yield* new NotDeployed({ at, message });
}) as never;
