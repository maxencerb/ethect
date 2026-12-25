/**
 * A bundler for tests: it runs the operations of smart accounts on the node of the test, with no
 * server and no key of a service.
 *
 * ```text
 * eth_estimateUserOperationGas  the deployment, the check and the calls, each run with
 *                               eth_simulateV1. A call that reverts is refused with its data
 * eth_sendUserOperation         handleOps run with eth_call: what the entry point refuses is
 *                               refused with its reason, as AA21 or AA25. Then handleOps is sent
 *                               from the last account the node has unlocked
 *                               One it holds is "Already known", and another with its nonce is
 *                               AA25: it holds one until its transaction is in a block
 *                               One made with `manual` keeps it, and drops it if it cannot run
 *                               any more once bundle is asked
 * eth_getUserOperationReceipt   read from the receipt of that transaction
 * eth_getUserOperationByHash    the operations it was given
 * ```
 *
 * It is no bundler for a real chain: it checks none of the rules of ERC-7562 on what an account
 * may read, and it estimates with a wide margin.
 */
import { Effect, Layer, Result, Semaphore } from "effect";
import { bytesOf } from "../abi/codec/hex.ts";
import { decodeParameters } from "../abi/codec/parameters.ts";
import { string } from "../abi/types/elementary.ts";
import { bytes32 } from "../abi/types/fixedBytes.ts";
import { address as addressType } from "../abi/types/hex.ts";
import { uint256 } from "../abi/types/integers.ts";
import { encode } from "../call/Call.ts";
import * as Fn from "../contract/Fn.ts";
import { nodeFees } from "../erc4337/bundler/fees.ts";
import { ask as askBundler, Bundler } from "../erc4337/bundler/service.ts";
import { type EntryPoint, handleOps, type Version } from "../erc4337/EntryPoint.ts";
import { fromV06 } from "../erc4337/operation/forms.ts";
import { outcomeOf } from "../erc4337/operation/logs.ts";
import { packedStruct, v06Struct } from "../erc4337/operation/structs.ts";
import type { UserOperation } from "../erc4337/UserOperation.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { fromWire } from "../errors/RpcError.ts";
import { ask } from "../internal/ask.ts";
import { chainOf, register } from "../internal/chain.ts";
import { chainId as nodeChainId } from "../internal/chainId.ts";
import * as Bytes from "../crypto/bytes.ts";
import type { _ } from "../internal/names.ts";
import * as Address from "../primitives/Address.ts";
import * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import * as Method from "../rpc/Method.ts";
import * as BundlerRpc from "../rpc/namespaces/BundlerRpc.ts";
import { accounts } from "../rpc/namespaces/eth/client.ts";
import { call, simulateV1 } from "../rpc/namespaces/eth/execution.ts";
import { sendTransaction, sendTransactionSync } from "../rpc/namespaces/eth/sending.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import { getTransactionReceipt } from "../rpc/namespaces/eth/transactions.ts";
import type * as Wire from "../rpc/shapes/bundler/UserOperation.ts";
import type * as Simulate from "../rpc/shapes/execution/Simulate.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import * as Transport from "../transport/service.ts";
import * as Batch from "./batch.ts";
import * as MockProvider from "./MockProvider.ts";

/** How the bundler sends. */
export interface Options {
  /**
   * Keeps the operations it is given until {@link bundle} is run: for a test of what a program
   * shows while one is pending, or of two in one transaction. Default: each is sent at once.
   */
  readonly manual?: boolean;
}

/** Sends what a manual bundler keeps. Bundlers of a test have it by this name (ERC-7769). */
const sendBundleNow = Method.make()("debug_bundler_sendBundleNow", [], Hash.schema);

/** An operation, as it came and as it is read. */
interface Kept {
  readonly operation: UserOperation;
  readonly wire: Wire.Any;
  readonly entryPoint: Address.Address;
}

/** An operation the bundler was given, and the transaction it went in. */
interface Known extends Kept {
  readonly hash: Hash.Hash;
  transaction?: Hash.Hash;
}

const isSome = <A>(all: ReadonlyArray<A>): all is readonly [A, ...ReadonlyArray<A>] =>
  all.length > 0;

const refusal = (code: number, message: string, data?: Hex.Hex): MockProvider.Failure => ({
  code,
  message,
  ...(data !== undefined && { data }),
});

/** What the node or the encoding of an operation failed with, as the bundler's own failure. */
const passedOn = (error: Transport.Error | AbiError): MockProvider.Failure =>
  error._tag === "RpcError"
    ? { code: error.code, message: error.message, data: error.data }
    : refusal(-32603, error.message);

/** The two forms of an operation: 0.6 has one of its own. */
const isV06 = (wire: Wire.Any): wire is Wire.V06 => "initCode" in wire;

const read = (wire: Wire.Any): Effect.Effect<UserOperation, MockProvider.Failure> =>
  isV06(wire)
    ? Effect.mapError(Effect.fromResult(fromV06(wire)), passedOn)
    : Effect.succeed(wire as UserOperation);

/** The versions that take `PackedUserOperation` are called the same way. */
const at = (wire: Wire.Any, address: Address.Address): EntryPoint => ({
  version: isV06(wire) ? "0.6" : "0.8",
  address,
});

const structOf = (wire: Wire.Any) => (isV06(wire) ? v06Struct : packedStruct);

/** What the entry point asks of an account before it runs its calls. */
const validateUserOp = (wire: Wire.Any) =>
  Fn.nonpayable<[operation: _, hash: _, missingFunds: _]>()("validateUserOp", {
    inputs: [structOf(wire), bytes32, uint256],
    outputs: uint256,
  });
/** What deploys the accounts, for the factories that serve nobody else. */
const senderCreator = Fn.view("senderCreator", { outputs: addressType });
const getUserOpHash = (wire: Wire.Any) =>
  Fn.view<[operation: _]>()("getUserOpHash", { inputs: [structOf(wire)], outputs: bytes32 });

/**
 * The state an operation that delegates its sender runs on: the code of a delegation (EIP-7702).
 */
const delegated = ({ sender, eip7702Auth }: UserOperation): StateOverride.StateOverride =>
  eip7702Auth ? { [sender]: { code: Hex.concat(["0xef0100", eip7702Auth.address]) } } : {};

/** `FailedOp(uint256 index, string reason)`, and `FailedOpWithRevert`, which has the data after. */
const failedOp = (data: unknown): { readonly index: number; readonly reason: string } | undefined =>
  !Hex.isHex(data) || !/^0x(220266b6|65c8fd4d)/.test(data)
    ? undefined
    : Result.getOrUndefined(
        Result.map(
          Result.flatMap(bytesOf(`0x${data.slice(10)}`), (bytes) =>
            decodeParameters([uint256, string], bytes),
          ),
          ([index, reason]) => ({ index: Number(index), reason: reason as string }),
        ),
      );

/**
 * The code ERC-7769 has for what the entry point refused: the signature, the paymaster, the rest.
 */
const codeOf = (reason: string) =>
  /^AA[23]4/.test(reason) ? -32507 : reason.startsWith("AA3") ? -32501 : -32500;

/** What a simulated call reverted with: anvil says it in the error alone. */
const revertOf = (call: Simulate.Call | undefined): Hex.Hex | undefined =>
  Hex.isHex(call?.error?.data) ? call.error.data : call?.returnData;

/** What an estimate adds to the gas a call was seen to use. */
const roomy = (gas: bigint) => (gas * 13n) / 10n + 20_000n;

/**
 * What the entry point does itself within the limit of a check, and that is not simulated: the
 * first nonce of a key writes an empty slot, and the account pays what it lacks in the entry point.
 */
const ENTRY_POINT_GAS = 60_000n;

/** Nothing here runs a paymaster on its own: its two limits are wide. */
const PAYMASTER_GAS = {
  paymasterVerificationGasLimit: 200_000n,
  paymasterPostOpGasLimit: 100_000n,
};

/** The most gas a simulated call is given. */
const PLENTY = 8_000_000n;

const make = Effect.fnUntraced(function* ({ manual = false }: Options) {
  const node = yield* Transport.Transport;
  const chainId = yield* nodeChainId;
  const known = new Map<Hash.Hash, Known>();
  let waiting: ReadonlyArray<Known> = [];
  // One at a time: what is on its way to the node is held by nobody yet.
  const lock = yield* Semaphore.make(1);

  /** The account that sends the bundles, and that the operations pay. */
  const bundler = Effect.map(ask(accounts()), (all) => all.at(-1)!);

  /**
   * The hash of an operation, asked of the entry point: what the contract calls it is what a
   * program waits for.
   */
  const hashOf = Effect.fnUntraced(function* (
    wire: Wire.Any,
    operation: UserOperation,
    entryPoint: Address.Address,
  ) {
    const data = yield* Fn.encodeCall(getUserOpHash(wire)(operation));
    return (yield* ask(
      call({ to: entryPoint, data }, "latest", delegated(operation)),
    )) as Hash.Hash;
  });

  /** Who calls the factories: the entry point itself for those of 0.6 and 0.7, that do not look. */
  const creatorOf = Effect.fnUntraced(function* (entryPoint: Address.Address) {
    const word = yield* ask(
      call({ to: entryPoint, data: yield* Fn.encodeCall(senderCreator()) }),
    ).pipe(Effect.catchReason("RpcError", "ExecutionReverted", () => Effect.succeed("0x")));
    return word === "0x" ? entryPoint : (`0x${word.slice(-40)}` as Address.Address);
  });

  /** The operations as one transaction, whose hash they are given. */
  const send = Effect.fnUntraced(function* (bundled: ReadonlyArray<Known>, from: Address.Address) {
    const [first] = bundled;
    if (first === undefined) return yield* Effect.fail(refusal(-32602, "No operation is waiting"));
    const operations = bundled.map(({ operation }) => operation);
    const { to, data } = yield* encode(
      handleOps({ entryPoint: at(first.wire, first.entryPoint), operations, beneficiary: from }),
    );
    const authorizationList = operations.flatMap(({ eip7702Auth }) => eip7702Auth ?? []);
    const gas = operations.reduce(
      (total, { callGasLimit, verificationGasLimit, preVerificationGas, ...rest }) =>
        total +
        callGasLimit +
        3n * verificationGasLimit +
        preVerificationGas +
        (rest.paymasterVerificationGasLimit ?? 0n) +
        (rest.paymasterPostOpGasLimit ?? 0n),
      1_000_000n,
    );
    const hash = yield* ask(
      sendTransaction({
        from,
        ...(to !== undefined && { to }),
        data,
        gas,
        ...(authorizationList.length > 0 && { authorizationList }),
      }),
    );
    for (const one of bundled) one.transaction = hash;
    return hash;
  });

  const estimate = Effect.fnUntraced(function* (
    wire: Wire.Any,
    entryPoint: Address.Address,
    override: StateOverride.StateOverride = {},
  ) {
    const operation = yield* read(wire);
    const { sender, factory, factoryData = "0x" } = operation;
    const deploys = factory !== undefined && factory !== "0x7702";
    const hash = yield* hashOf(wire, operation, entryPoint);
    const check = yield* Fn.encodeCall(validateUserOp(wire)(operation, hash, 0n));
    // each sees what the one before it left
    const [block] = yield* ask(
      simulateV1({
        blockStateCalls: [
          {
            stateOverrides: { ...delegated(operation), ...override },
            calls: [
              ...(deploys
                ? [
                    {
                      from: yield* creatorOf(entryPoint),
                      to: factory,
                      data: factoryData,
                      gas: PLENTY,
                    },
                  ]
                : []),
              { from: entryPoint, to: sender, data: check, gas: PLENTY },
              { from: entryPoint, to: sender, data: operation.callData, gas: PLENTY },
            ],
          },
        ],
      }),
    );
    const results = block?.calls ?? [];
    const [deployment, checked, ran] = deploys ? results : [undefined, ...results];
    if (deployment?.status === "failure") {
      return yield* Effect.fail(refusal(-32500, "AA13 initCode failed or OOG"));
    }
    if (checked?.status !== "success") {
      return yield* Effect.fail(refusal(-32500, "AA23 reverted", revertOf(checked)));
    }
    if (ran?.status !== "success") {
      return yield* Effect.fail(
        refusal(-32521, "The calls of the operation reverted", revertOf(ran)),
      );
    }
    return {
      // what the transaction of the bundle costs to this one, and the bytes of a signature
      preVerificationGas: 60_000n + 16n * BigInt(Hex.size(check)),
      verificationGasLimit: roomy(checked.gasUsed + (deployment?.gasUsed ?? 0n)) + ENTRY_POINT_GAS,
      callGasLimit: roomy(ran.maxUsedGas ?? ran.gasUsed),
      ...(operation.paymaster !== undefined && !isV06(wire) && PAYMASTER_GAS),
    };
  });

  /** What the entry point refuses of a bundle, if it does: the first operation that fails. */
  const refusedOf = Effect.fnUntraced(function* (
    [first, ...rest]: readonly [Kept, ...ReadonlyArray<Kept>],
    from: Address.Address,
  ) {
    const operations = [first, ...rest].map(({ operation }) => operation);
    const { to, data } = yield* encode(
      handleOps({ entryPoint: at(first.wire, first.entryPoint), operations, beneficiary: from }),
    );
    const state = Object.assign({}, ...operations.map(delegated)) as StateOverride.StateOverride;
    return yield* ask(
      call({ from, ...(to !== undefined && { to }), data, gas: 30_000_000n }, "latest", state),
    ).pipe(
      Effect.as(undefined),
      Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) =>
        Effect.succeed({ data, ...failedOp(data) }),
      ),
    );
  });

  /**
   * Whether the bundler has an operation in hand: it waits for a bundle, or its transaction for a
   * block. One whose transaction the node no longer knows is not held: the chain was set back.
   */
  const isHeld = Effect.fnUntraced(function* (one: Known) {
    if (waiting.includes(one)) return true;
    return one.transaction !== undefined && (yield* Batch.standing(one.transaction)) === "pending";
  });

  const take = Effect.fnUntraced(function* (wire: Wire.Any, entryPoint: Address.Address) {
    const operation = yield* read(wire);
    const from = yield* bundler;
    const hash = yield* hashOf(wire, operation, entryPoint);
    for (const same of known.values()) {
      const { sender, nonce } = same.operation;
      if (sender !== operation.sender || nonce !== operation.nonce) continue;
      if (!(yield* isHeld(same))) continue;
      return yield* Effect.fail(
        same.hash === hash
          ? refusal(-32602, "Already known")
          : refusal(-32500, "AA25 invalid account nonce: another operation is waiting with it"),
      );
    }
    const refused = yield* refusedOf([{ operation, wire, entryPoint }], from);
    if (refused !== undefined) {
      const { reason, data } = refused;
      return yield* Effect.fail(
        reason === undefined
          ? refusal(-32500, "The entry point reverted", data)
          : refusal(codeOf(reason), reason),
      );
    }
    const one: Known = { hash, operation, wire, entryPoint };
    known.set(hash, one);
    if (manual) waiting = [...waiting, one];
    else yield* send([one], from);
    return hash;
  }, Semaphore.withPermit(lock));

  /** Sends what is waiting, but for what cannot run any more: one whose nonce was used since. */
  const bundleNow = Effect.gen(function* () {
    const from = yield* bundler;
    let bundled = waiting;
    waiting = [];
    while (isSome(bundled)) {
      const refused = yield* refusedOf(bundled, from);
      if (refused?.index === undefined) break;
      bundled = bundled.filter((_, index) => index !== refused.index);
    }
    return yield* send(bundled, from);
  }).pipe(Semaphore.withPermit(lock));

  /** The receipt of the transaction an operation went in, once there is one. */
  const mined = (hash: Hash.Hash) =>
    Effect.gen(function* () {
      const one = known.get(hash);
      if (one?.transaction === undefined) return undefined;
      const receipt = yield* ask(getTransactionReceipt(one.transaction));
      return receipt === null ? undefined : { ...one, receipt };
    });

  const receiptOf = Effect.fnUntraced(function* (hash: Hash.Hash) {
    const found = yield* mined(hash);
    if (found === undefined) return null;
    const { receipt, entryPoint, operation } = found;
    const outcome = outcomeOf(receipt.logs, entryPoint, hash);
    if (outcome === undefined) return null;
    const logs = receipt.logs.slice(outcome.logs.from, outcome.logs.to);
    // UserOperationEvent(hash, sender, paymaster; nonce, success, cost, gas)
    const { data } = logs.at(-1)!;
    const word = (index: number) => BigInt(`0x${data.slice(2 + index * 64, 66 + index * 64)}`);
    return {
      userOpHash: hash,
      entryPoint,
      sender: operation.sender,
      nonce: operation.nonce,
      ...(operation.paymaster !== undefined && { paymaster: operation.paymaster }),
      actualGasCost: word(2),
      actualGasUsed: word(3),
      success: outcome.success,
      ...(outcome.data !== "0x" && { reason: outcome.data }),
      logs,
      receipt,
    };
  });

  /** What answers a method on the node, with its failures as those of the bundler. */
  const onNode = <A>(
    effect: Effect.Effect<
      A,
      MockProvider.Failure | Transport.Error | AbiError,
      Transport.Transport
    >,
  ): Effect.Effect<A, MockProvider.Failure> =>
    effect.pipe(
      Effect.provideService(Transport.Transport, node),
      Effect.mapError((error) => ("_tag" in error ? passedOn(error) : error)),
    );

  const handlers = [
    MockProvider.handler(BundlerRpc.chainId, () => Effect.succeed(chainId)),
    MockProvider.handler(BundlerRpc.estimateUserOperationGas, (operation, entryPoint, override) =>
      onNode(estimate(operation, entryPoint, override)),
    ),
    MockProvider.handler(BundlerRpc.sendUserOperation, (operation, entryPoint) =>
      onNode(take(operation, entryPoint)),
    ),
    MockProvider.handler(BundlerRpc.getUserOperationReceipt, (hash) => onNode(receiptOf(hash))),
    MockProvider.handler(BundlerRpc.getUserOperationByHash, (hash) =>
      onNode(
        Effect.map(mined(hash), (found) => {
          const one = found ?? known.get(hash);
          return one === undefined
            ? null
            : {
                userOperation: one.wire,
                entryPoint: one.entryPoint,
                blockNumber: found?.receipt.blockNumber ?? null,
                blockHash: found?.receipt.blockHash ?? null,
                transactionHash: found?.receipt.transactionHash ?? null,
              };
        }),
      ),
    ),
    MockProvider.handler(sendBundleNow, () => onNode(bundleNow)),
  ];
  const transport: Transport.Transport["Service"] = {
    request: (method, params) => {
      const handler = handlers.find((handler) => handler.method === method);
      return handler === undefined
        ? Effect.fail(fromWire(refusal(-32601, `The method ${method} is not one of TestBundler`)))
        : Effect.mapError(handler.respond(params), (error) =>
            fromWire(error as MockProvider.Failure),
          );
    },
  };
  const chain = chainOf(node);
  if (chain !== undefined) register(transport, chain);
  return { transport, chainId, fees: nodeFees };
});

/**
 * A bundler over the node in context. The node has to be one whose accounts are unlocked and that
 * has `eth_simulateV1`, as anvil: on a fork of a real chain, the entry points and the factories
 * of smart accounts are already there.
 *
 * ```text
 * service   gives Bundler.Bundler, from Transport
 * RPC       eth_chainId
 * ```
 */
export const layer = (
  options: Options = {},
): Layer.Layer<Bundler, Transport.Error, Transport.Transport> =>
  Layer.effect(Bundler)(make(options));

/**
 * Has a bundler made with `manual` send what it was given, as one transaction: its hash. The
 * operations must be for one entry point. One that cannot run any more is dropped, as a bundler
 * does: another operation used its nonce.
 *
 * ```text
 * service   Bundler
 * RPC       debug_bundler_sendBundleNow, to the bundler
 * ```
 */
export const bundle: Effect.Effect<Hash.Hash, Transport.Error, Bundler> = Effect.suspend(() =>
  askBundler(ask(sendBundleNow())),
);

/** The contract that deploys others at the same address on every chain. Anvil starts with it. */
const DEPLOYER = "0x4e59b44847b379578588920ca78fbf26c0b4956c" as Address.Address;

/** What the authors of each entry point deployed it with. */
const SALT: Record<Version, Hash.Hash> = {
  "0.6": `0x${"00".repeat(32)}`,
  "0.7": "0x90d8084deab30c2a37c45e8d47f49f2f7965183cb6990a98943ef94940681de3",
  "0.8": "0x0a59dbff790c23c976a548690c27297883cc66b4c67024f9117b0238995e35e9",
  "0.9": `0x${"00".repeat(32)}`,
} as Record<Version, Hash.Hash>;

/**
 * Puts an entry point on a chain that has none, as a new anvil, and gives it where it came out:
 * at its usual address, with the init code its authors published. That code is not in this
 * package: it is in `@account-abstraction/contracts`, whose license is another one.
 *
 * ```text
 * service   Transport
 * RPC       eth_getCode, eth_accounts, eth_sendTransaction
 * ```
 */
export const deployEntryPoint = (
  version: Version,
  initCode: Hex.Hex,
): Effect.Effect<EntryPoint, Transport.Error, Transport.Transport> =>
  Effect.gen(function* () {
    const address = yield* Effect.orDie(
      Address.fromCreate2({
        from: DEPLOYER,
        salt: SALT[version],
        initCodeHash: Hash.keccak256(Bytes.fromDigits(initCode, 2)),
      }),
    );
    if ((yield* ask(getCode(address))) === "0x") {
      const [from] = yield* ask(accounts());
      yield* ask(
        sendTransactionSync({
          from: from!,
          to: DEPLOYER,
          data: Hex.concat([SALT[version], initCode]),
        }),
      );
    }
    return { version, address };
  });
