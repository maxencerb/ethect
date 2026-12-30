/**
 * An operation from the calls it runs.
 *
 * ```text
 * together        the nonce            node: eth_call getNonce(sender, key)
 *                 how it gets there    node: eth_getCode, for an account that says how. One that
 *                                      delegates (EIP-7702) has a stand-in for its authorization,
 *                                      which its key signs with the operation
 *                 the fees             Bundler.fees
 *                 the calls            encoded by the account
 * with a paymaster                     Paymaster.stub
 * the gas                              bundler: eth_estimateUserOperationGas, with a signature
 *                                      that only has the length of a real one
 *                                      none when the gas is given, and a second one when it is
 *                                      refused to an account that cannot pay: for how much it needs
 * with a paymaster                     Paymaster.data, unless the stub was final
 * ```
 */
import { BigInt as BigInts, Effect, Option } from "effect";
import * as Call from "../../call/Call.ts";
import { fromCode, toCode } from "../../delegation/code.ts";
import type * as Fn from "../../contract/Fn.ts";
import type { AbiError } from "../../errors/AbiError.ts";
import { ask } from "../../internal/ask.ts";
import type { Calls } from "../../internal/calls.ts";
import { merge } from "../../internal/merge.ts";
import { estimateUserOperationGas } from "../../rpc/namespaces/BundlerRpc.ts";
import { getCode, getTransactionCount } from "../../rpc/namespaces/eth/state.ts";
import type { StateOverride } from "../../rpc/shapes/execution/StateOverride.ts";
import type { SignerError } from "../../signer/errors.ts";
import { Reverted } from "../../signer/Estimate.ts";
import { TxUnsupported, unsendable, wrongMaxima } from "../../tx/errors.ts";
import { Options } from "../../tx/options.ts";
import { measured } from "../../tx/why.ts";
import * as Address from "../../primitives/Address.ts";
import type * as Transport from "../../transport/service.ts";
import { nodeOnChain } from "../bundler/onChain.ts";
import { ask as toBundler, Bundler } from "../bundler/service.ts";
import { Paymaster, type Stub } from "../Paymaster.ts";
import type { Execution, SmartAccount } from "../SmartAccount.ts";
import type { Gas, On, PrepareOptions, Unsigned } from "../UserOperation.ts";
import { asked } from "./asked.ts";
import { feesOf, fitting, type Set } from "./fees.ts";
import { heldBy, isDeployed, nonceOf } from "./reads.ts";
import { UserOperationRefused } from "./refused.ts";
import { signed } from "./wire.ts";
import type * as Tx from "../../tx/Tx.ts";
import type { Reverted as TxReverted, Sendable } from "../../tx/Tx.ts";

/** What preparing fails with. A node and a bundler that are on two chains are a `SignerError`. */
type Failure = UserOperationRefused | Reverted | SignerError | AbiError | Transport.Error;

/** What an account runs. It deploys no contract: a call with no address is refused. */
export const executions = (
  calls: ReadonlyArray<Call.Encoded>,
): Effect.Effect<ReadonlyArray<Execution>, TxUnsupported> => {
  const runs = calls.flatMap(({ to, ...call }) => (to === undefined ? [] : [{ to, ...call }]));
  return runs.length === calls.length
    ? Effect.succeed(runs)
    : Effect.fail(
        new TxUnsupported({
          reason: { _tag: "Creation" },
          message:
            "A smart account calls contracts and deploys none: deploy through a factory contract",
        }),
      );
};

/** The fields of an operation that put its account on the chain: none once it is there. */
export type Arrival = Pick<Unsigned, "factory" | "factoryData" | "eip7702Auth">;

/** What deploys the account, or has it run the code it needs, when nothing did yet. */
export const arrivalOf = (
  { address, deployment, delegation }: SmartAccount,
  chainId: number,
): Effect.Effect<Arrival, UserOperationRefused | Transport.Error, Transport.Transport> => {
  if (delegation !== undefined) return delegated(address, delegation, chainId);
  return deployment === undefined
    ? Effect.succeed({})
    : Effect.map(isDeployed(address), (deployed) =>
        deployed ? {} : { factory: deployment.factory, factoryData: deployment.factoryData },
      );
};

/** A signature as long as a real one, by nobody. */
const STAND_IN = {
  r: "0xfffffffffffffffffffffffffffffff000000000000000000000000000000000",
  s: "0x7aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  yParity: 1,
} as const;

/**
 * What delegates an account that runs no code yet, with a stand-in for the signature of its key:
 * who has a signed authorization can use it alone, and the bundler and the paymaster are shown the
 * operation before anybody agreed to it. `sign` puts the real one in. The hash of the operation
 * covers the address of the contract alone, so it is the same with both.
 *
 * Another transaction carries the authorization, so it is for the nonce the account has now, and
 * not for the one after.
 */
const delegated = Effect.fnUntraced(function* (
  account: Address.Address,
  { address }: NonNullable<SmartAccount["delegation"]>,
  chainId: number,
) {
  const code = yield* ask(getCode(account));
  if (code.toLowerCase() === toCode(address)) return {};
  if (code !== "0x") {
    return yield* new UserOperationRefused({
      reason: { _tag: "Deployment" },
      message: Option.match(fromCode(code), {
        onNone: () => `The account ${account} is a contract: it cannot run the code of ${address}`,
        onSome: (other) =>
          `The account ${account} delegates to ${other} already, and not to ${address}: it is left as it is, since it may hold state and owners of its own. Delegation.set replaces it`,
      }),
    });
  }
  const nonce = yield* ask(getTransactionCount(account));
  return {
    factory: "0x7702",
    eip7702Auth: { ...STAND_IN, chainId: BigInt(chainId), address, nonce: BigInt(nonce) },
  } as const;
});

const none: Gas = { callGasLimit: 0n, verificationGasLimit: 0n, preVerificationGas: 0n };

/** Gas may come from a whole operation. Only its limits go into the one being prepared. */
const limitsOf = ({
  callGasLimit,
  verificationGasLimit,
  preVerificationGas,
  ...rest
}: Partial<Gas>): Partial<Gas> => ({
  ...(callGasLimit !== undefined && { callGasLimit }),
  ...(verificationGasLimit !== undefined && { verificationGasLimit }),
  ...(preVerificationGas !== undefined && { preVerificationGas }),
  ...paymasterGas(rest),
});

/** An estimate with what the account says it misses, and no less than the least it says. */
const completed = (estimate: Gas, { minimumGas = {}, missedGas = {} }: SmartAccount): Gas => ({
  ...estimate,
  ...Object.fromEntries(
    Object.entries(limitsOf({ ...minimumGas, ...missedGas })).map(([key]) => {
      const name = key as keyof Gas;
      return [
        name,
        BigInts.max((estimate[name] ?? 0n) + (missedGas[name] ?? 0n), minimumGas[name] ?? 0n),
      ];
    }),
  ),
});

/** Whether every limit was given: the bundler is then asked nothing. */
const isWhole = (gas: Partial<Gas>, sponsored: boolean, { version }: On["entryPoint"]) =>
  gas.callGasLimit !== undefined &&
  gas.verificationGasLimit !== undefined &&
  gas.preVerificationGas !== undefined &&
  (!sponsored ||
    version === "0.6" ||
    (gas.paymasterVerificationGasLimit !== undefined && gas.paymasterPostOpGasLimit !== undefined));

/** What an operation is made of, once it is known which nonce it takes. */
export interface Parts<E, R> {
  readonly account: SmartAccount;
  readonly calls: ReadonlyArray<Execution>;
  readonly nonce: Effect.Effect<bigint, Failure, R>;
  readonly arrival: Effect.Effect<Arrival, Failure | E, R>;
  /** Those that were set. The bundler says the others. */
  readonly fees?: Set | undefined;
  /** The most that it takes in fees, and for a unit of gas. */
  readonly maxima?: Tx.Maxima | undefined;
  readonly gas?: Partial<Gas> | undefined;
  readonly paymaster?: Paymaster["Service"] | undefined;
}

type CallReverted = UserOperationRefused & {
  readonly cause: { readonly reason: { readonly _tag: "ExecutionReverted" } };
};

/**
 * Whether what refused an estimate is a call of the operation. A revert that has a code of the
 * entry point is one of its checks.
 */
const isRevert = (error: UserOperationRefused | Transport.Error): error is CallReverted =>
  error._tag === "UserOperationRefused" &&
  error.code === undefined &&
  error.cause?.reason._tag === "ExecutionReverted";

/** The revert of an estimate, with the call that reverted when the account says which. */
const byCall = ({ revert }: SmartAccount, data: Reverted["data"]): Reverted => {
  const opened = data === undefined ? undefined : revert?.(data);
  return new Reverted({ data, ...opened });
};

/** More ether than an operation costs. */
const RICH = 10n ** 24n;

/**
 * The gas of an operation, with a signature that only has the length of a real one. A bundler
 * can refuse the estimate itself to an account that has no ether. It is then asked once more, as
 * if the account had some: how much it needs is what a person has to know.
 */
const estimate = Effect.fnUntraced(function* (
  account: SmartAccount,
  operation: Unsigned,
  draft: Unsigned,
  on: On,
) {
  const { address: sender, entryPoint, stubSignature: signature } = account;
  const wire = yield* signed({ ...operation, signature }, entryPoint);
  const gasOf = (override?: StateOverride) =>
    Effect.map(estimateUserOperationGas(wire, entryPoint.address, override), (gas) =>
      completed(gas, account),
    );
  const limited = Effect.match(toBundler(ask(gasOf({ [sender]: { balance: RICH } }))), {
    onFailure: () => draft,
    onSuccess: (gas): Unsigned => ({ ...draft, ...gas }),
  });
  return yield* asked(gasOf(), draft, on, heldBy(sender, entryPoint), limited).pipe(
    Effect.mapError((error) =>
      isRevert(error) ? byCall(account, error.cause.reason.data) : error,
    ),
  );
});

export const prepared: <E = never, R = never>(
  parts: Parts<E, R>,
) => Effect.Effect<Unsigned, Failure | E, R | Bundler | Transport.Transport> = Effect.fnUntraced(
  function* (parts) {
    const { account, calls, paymaster, fees: set = {}, gas = {}, maxima = {} } = parts;
    const given = limitsOf(gas);
    const { entryPoint, address: sender } = account;
    const { chainId } = yield* Bundler;
    const on: On = { entryPoint, chainId };
    const [nonce, arrival, price, callData] = yield* Effect.all(
      [parts.nonce, parts.arrival, feesOf(set, maxima.maxGasPrice), account.encodeCalls(calls)],
      { concurrency: "unbounded" },
    );
    /** The operation under the `maxFee`: its cap is lowered, unless a paymaster signed over it. */
    const fits = (operation: Unsigned, isSigned?: boolean) =>
      fitting(operation, set, maxima.maxFee, entryPoint, isSigned);
    const { maxFeePerGas, maxPriorityFeePerGas } = yield* fits({
      sender,
      nonce,
      callData,
      ...price,
      ...none,
      ...given,
    });
    const start = {
      sender,
      nonce,
      ...arrival,
      callData,
      maxFeePerGas,
      maxPriorityFeePerGas,
      ...none,
    };
    const { isFinal = false, ...sponsorship } =
      paymaster === undefined
        ? { isFinal: true }
        : yield* Effect.flatMap(paymaster.stub({ operation: { ...start, ...given }, ...on }), paid);
    // what the paymaster says of its own gas is more than an estimate can find
    const limits = { ...paymasterGas(sponsorship), ...given };
    const draft: Unsigned = { ...start, ...sponsorship, ...limits };
    const estimated = isWhole(limits, paymaster !== undefined, entryPoint)
      ? {}
      : yield* estimate(account, { ...start, ...sponsorship }, draft, on);
    const measured: Unsigned = { ...draft, ...estimated, ...limits };
    const operation = yield* fits(measured, paymaster !== undefined && isFinal);
    if (paymaster === undefined || isFinal) return operation;
    const { isFinal: _, ...signs } = yield* Effect.flatMap(
      paymaster.data({ operation: { ...operation }, ...on }),
      paid,
    );
    return yield* fits({ ...operation, ...signs }, true);
  },
);

/**
 * What a paymaster answered, once it names a contract. The zero address says that nobody pays, and
 * the entry point then takes it from the account.
 */
const paid = (sponsorship: Stub): Effect.Effect<Stub, UserOperationRefused> => {
  const { paymaster, paymasterData, isFinal } = sponsorship;
  if (Address.isAddress(paymaster) && BigInt(paymaster) !== 0n) {
    return Effect.succeed({
      paymaster,
      paymasterData,
      ...paymasterGas(sponsorship),
      ...(isFinal !== undefined && { isFinal }),
    });
  }
  return Effect.fail(
    new UserOperationRefused({
      reason: { _tag: "Paymaster" },
      message: `Nobody pays for the operation: the paymaster answered with ${paymaster}, which is ${Address.isAddress(paymaster) ? "the zero address" : "no address"}`,
    }),
  );
};

/** The two gas limits a sponsorship says, without those it leaves out. */
const paymasterGas = ({
  paymasterVerificationGasLimit,
  paymasterPostOpGasLimit,
}: Partial<Gas>): Partial<Gas> => ({
  ...(paymasterVerificationGasLimit !== undefined && { paymasterVerificationGasLimit }),
  ...(paymasterPostOpGasLimit !== undefined && { paymasterPostOpGasLimit }),
});

/** An operation of calls given by a program, whose revert is read with the errors they declare. */
const ofCalls = Effect.fnUntraced(function* (
  account: SmartAccount,
  calls: Calls,
  given: PrepareOptions,
  paymaster?: Paymaster["Service"],
) {
  const { maxGasPrice, maxFee } = yield* Options;
  const maxima = merge<PrepareOptions>({ maxGasPrice, maxFee }, given);
  const wrong = wrongMaxima(maxima);
  if (wrong !== undefined) return yield* wrong;
  const { nonceKey, fees, gas } = maxima;
  const refused = unsendable(calls);
  if (refused !== undefined) return yield* refused;
  const { address, entryPoint } = account;
  const bundler = yield* Bundler;
  yield* nodeOnChain(bundler);
  const key = nonceKey ?? account.nonceKey?.(0n) ?? 0n;
  const encoded = yield* Effect.forEach(calls, (call) => Call.encode(call));
  return yield* prepared({
    account,
    calls: yield* executions(encoded),
    nonce: nonceOf(entryPoint, address, key),
    arrival: arrivalOf(account, bundler.chainId),
    fees,
    maxima,
    gas,
    paymaster,
  }).pipe(Effect.catchTag("EstimateReverted", (found) => measured(found, calls, encoded, address)));
});

/**
 * An operation of an account that pays for its own gas: with ether it holds, or that it left in
 * the entry point. Nobody has signed anything yet, and nothing is sent. An operation that delegates
 * its account (EIP-7702) has an authorization that only looks like one: `sign` puts the real one
 * in.
 *
 * With a `maxFee` or a `maxGasPrice`, in the options or piped around it, the cap of the bundler is
 * lowered to what fits. When it does not fit it fails with a `Signer.Error`, `FeeTooHigh` or
 * `GasPriceTooHigh`.
 *
 * It fails with `UserOperation.Refused` for an operation the entry point would not run. When its
 * calls revert, it fails with `Tx.Reverted`, as `Tx.send` does, with the error the contract declares.
 *
 * ```text
 * service   Bundler, Transport
 * RPC       to the node: eth_call for the nonce. eth_getCode for an account that can be deployed
 *           or that delegates, and eth_getTransactionCount when it has to delegate. eth_chainId,
 *           once, when the transport was made for no chain
 *           to the bundler: its fees, eth_estimateUserOperationGas
 * ```
 */
export const prepare: <const C extends ReadonlyArray<Sendable>>(
  account: SmartAccount,
  calls: C,
  options?: PrepareOptions,
) => Effect.Effect<
  Unsigned,
  // the errors the calls declare
  | TxReverted<
      C[number] extends infer U
        ? U extends { readonly data: Fn.Data<any, infer E, any, any> }
          ? E
          : never
        : never
    >
  // what a type of your own in the calls fails with
  | (C[number] extends infer U
      ? U extends { readonly data: Fn.Data<any, any, any, infer F> }
        ? F
        : never
      : never)
  | UserOperationRefused
  | SignerError
  | TxUnsupported
  | AbiError
  | Transport.Error,
  Bundler | Transport.Transport
> = ((account: SmartAccount, calls: Calls, options: PrepareOptions = {}) =>
  ofCalls(account, calls, options)) as never;

/**
 * An operation somebody else pays for: `prepare`, with the paymaster asked twice, before the gas
 * is estimated and once it is known. Its fields are signed by the paymaster: an operation that
 * is changed after is refused. A `maxFee` holds whoever pays, and counts the gas of the paymaster: what
 * does not fit fails before the paymaster signs, unless it asks for more gas as it signs.
 *
 * ```text
 * service   Bundler, Paymaster, Transport
 * RPC       those of prepare, and to the paymaster service: pm_getPaymasterStubData,
 *           pm_getPaymasterData
 * ```
 */
export const prepareSponsored: <const C extends ReadonlyArray<Sendable>>(
  account: SmartAccount,
  calls: C,
  options?: PrepareOptions,
) => Effect.Effect<
  Unsigned,
  // the errors the calls declare
  | TxReverted<
      C[number] extends infer U
        ? U extends { readonly data: Fn.Data<any, infer E, any, any> }
          ? E
          : never
        : never
    >
  // what a type of your own in the calls fails with
  | (C[number] extends infer U
      ? U extends { readonly data: Fn.Data<any, any, any, infer F> }
        ? F
        : never
      : never)
  | UserOperationRefused
  | SignerError
  | TxUnsupported
  | AbiError
  | Transport.Error,
  Bundler | Paymaster | Transport.Transport
> = ((account: SmartAccount, calls: Calls, options: PrepareOptions = {}) =>
  Effect.flatMap(Paymaster, (paymaster) => ofCalls(account, calls, options, paymaster))) as never;
