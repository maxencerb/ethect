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
import { Effect, Predicate, Result } from "effect";
import type * as Abi from "../abi/Abi.ts";
import { declared } from "../abi/json/item.ts";
import type { FromJson as ContractOf, FunctionOf } from "../abi/json/types.ts";
import { constructorOf, read, structsOf, texts } from "../abi/parse/signature.ts";
import type { CheckedWithConstructor, ConstructorIn, ParseAll } from "../abi/parse/types.ts";
import * as Call from "../call/Call.ts";
import type * as Contract from "../contract/Contract.ts";
import type * as Err from "../contract/Err.ts";
import type * as Fn from "../contract/Fn.ts";
import { TypeId } from "../contract/internal/function.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { ErrorOf, Values } from "../internal/abi.ts";
import type { Defined, Matching, Named, Unnamed } from "../internal/names.ts";
import type * as Hex from "../primitives/Hex.ts";
import { type Constructor, type Deploy, deployOf, failing, none } from "./define.ts";

export type { Deploy } from "./define.ts";
export { deployed, find, NotDeployed } from "./deployed.ts";
export { address, type Deterministic, deterministic } from "./deterministic.ts";
export { AlreadyDeployed, factory } from "./explain.ts";

/** The constructor an item of a JSON ABI declares, read as a function, and the errors beside it. */
const constructorIn = (item: unknown, errors: ReadonlyArray<Err.Any>): Constructor => {
  if (!Predicate.isObject(item)) return { ...none, errors };
  const { stateMutability } = item as { readonly stateMutability?: unknown };
  if (stateMutability === "view" || stateMutability === "pure") {
    return failing(`A constructor is nonpayable or payable, not ${stateMutability}`);
  }
  const declaration = declared({ ...item, type: "function", name: "constructor", outputs: [] });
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

/**
 * Of an ABI only known when the program runs: it takes any arguments, and ether. Whether its
 * constructor does is not known here, and a verb takes what may be payable.
 */
type Loose = Deploy<ReadonlyArray<unknown>, InstanceType<Err.Any>, "payable">;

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

/** The bytecode, then what the constructor declares. `Names` are those of its inputs. */
type Make<Names extends ReadonlyArray<unknown>> =
  /**
   * A contract to deploy: its bytecode, then the types of what its constructor takes, as
   * `Deploy.make(bytecode, { inputs: [Abi.address] })`.
   */
  <
    const Inputs extends ReadonlyArray<Abi.Type<any, any>> = readonly [],
    const Errors extends ReadonlyArray<Err.Any> = readonly [],
    const Payable extends boolean = false,
  >(
    bytecode: string,
    ...constructor: Defined<
      Names,
      Inputs,
      {
        /** The types of what it takes, in order. Left out, it takes nothing. */
        readonly inputs?: Inputs & Matching<Values<Inputs>, Names>;
        /** The custom errors the constructor can revert with. */
        readonly errors?: Errors;
        /** Whether the constructor takes ether. Default `false`. */
        readonly payable?: Payable;
      }
    >
  ) => Deploy<
    Named<Values<Inputs>, Names>,
    InstanceType<Errors[number]>,
    Payable extends true ? "payable" : "nonpayable",
    ErrorOf<Inputs>
  >;

/** {@link make}: at once, or after a call that names the inputs. */
interface Maker extends Make<Unnamed> {
  /** Names the inputs first, for whoever deploys: `Deploy.make<[owner: _]>()(bytecode, { … })`. */
  <Names extends ReadonlyArray<unknown> = Unnamed>(): Make<Names>;
}

/** What {@link make} is given, whatever the types. */
interface Written {
  readonly inputs?: ReadonlyArray<Abi.Type<any, any>>;
  readonly errors?: ReadonlyArray<Err.Any>;
  readonly payable?: boolean;
}

const made = (bytecode: string, { inputs = [], errors = [], payable }: Written = {}) =>
  deployOf(bytecode, { inputs, errors, mutability: payable === true ? "payable" : "nonpayable" });

/**
 * A contract to deploy, by hand, as `Fn.nonpayable` defines a function: the types of the
 * constructor's arguments, `Deploy.make(bytecode, { inputs: [Abi.address] })`. A call of its own
 * first names them, `Deploy.make<[owner: _]>()(bytecode, { … })`.
 */
export const make: Maker = ((...written: [] | [string, Written?]) =>
  written.length === 0 ? made : made(...written)) as never;

/**
 * The init code of a deployment: the bytecode, then the arguments. It is what the transaction
 * carries, and what CREATE2 hashes (`Address.fromCreate2`).
 */
export const initCode = <F>(
  deployment: Call.Creation<any, any, F>,
): Effect.Effect<Hex.Hex, AbiError | F> =>
  Effect.map(Call.encode(deployment as Call.Call<any, any, F>), ({ data }) => data);
