/**
 * What calls cost to send, before they are sent.
 *
 * ```text
 * the gas    one call        eth_estimateGas(call)
 *            several         eth_simulateV1(calls): each sees the ones before it
 *            and Tx.GasMargin on it, for the limit
 *            a limit is set  that limit, and nothing is asked for that call
 *   refused, or reverted without a word, or in any words for an account that runs code
 *                            the same once more, with a balance that pays anything as a state
 *                            override. It is what says the cost to an account that cannot pay
 *   refused again            the first refusal: a node that takes no override
 * the fees   eth_getBlockByNumber("latest"), eth_maxPriorityFeePerGas: as a local key fills them
 * the blobs  eth_blobBaseFee, for a call that carries some
 * ```
 *
 * With `Tx.delegate`, the account has the code of the delegate as a state override, and the first
 * transaction an authorization that nobody signed. It costs what a signed one does, but for the code
 * the account takes, since Glamsterdam. Every limit has that. One that has code already pays none of
 * it, which `eth_getCode` says.
 *
 * The account's own balance comes first: a call may read it, and what it costs depends on it.
 */
import { Effect } from "effect";
import * as Call from "../call/Call.ts";
import { funding } from "../call/batching/aggregate.ts";
import { Options as Reading } from "../call/read.ts";
import * as Layouts from "../crypto/transaction/layouts.ts";
import { delegatedIn } from "../delegation/code.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { ask } from "../internal/ask.ts";
import type { Input } from "../internal/calls.ts";
import { chainOf } from "../internal/chain.ts";
import { chargesLimit } from "../internal/chargesLimit.ts";
import { miscounted, ofEach, shared } from "../internal/fields.ts";
import { merge } from "../internal/merge.ts";
import type * as Address from "../primitives/Address.ts";
import { getCode } from "../rpc/namespaces/eth/state.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type { SignerError } from "../signer/errors.ts";
import type * as Estimate from "../signer/Estimate.ts";
import { carrying, unsigned } from "../signer/local/authorizations.ts";
import { feesOf, possible, sendable } from "../signer/local/drafts.ts";
import * as Fees from "../signer/local/fees.ts";
import * as Gas from "../signer/local/gas.ts";
import type { Sender } from "../signer/service.ts";
import { explained } from "../signer/unsent.ts";
import * as Transport from "../transport/service.ts";
import { nowhereAmong, type TxUnsupported, wrongMaxima } from "./errors.ts";
import { Delegating, Options } from "./options.ts";
import type {
  Reverted,
  Cost,
  EstimatedFields,
  EstimateOptions,
  Fails,
  Fields,
  Given,
  Reverts,
  Sendable,
} from "./Tx.ts";
import { origin } from "./simulate/origin.ts";
import { measured } from "./why.ts";

/**
 * What may be said of an account that cannot pay: a refusal of the node, or a revert that says
 * nothing. When the account runs code, it is that code that pays for its calls, and any revert may
 * be of the ether it lacks, in the words of the contract.
 */
const mayBeFunds =
  (runsCode: boolean) =>
  (error: Estimate.Reverted | TxUnsupported | Transport.Error): boolean =>
    error._tag === "RpcError" ||
    (error._tag === "EstimateReverted" && (runsCode || (error.data ?? "0x") === "0x"));

/** The gas of each call, whether or not the account can pay for it. */
const gasOf = (
  from: Address.Address,
  calls: ReadonlyArray<Call.Encoded>,
  fields: ReadonlyArray<Fields>,
  { blockGas }: Fees.Market,
  under: StateOverride.StateOverride | undefined,
  runsCode: boolean,
) =>
  Gas.measure(from, calls, fields, blockGas, under).pipe(
    Effect.catchIf(mayBeFunds(runsCode), (first) =>
      Effect.mapError(Gas.measure(from, calls, fields, blockGas, funding(from, under)), (second) =>
        // with the balance out of the way, a revert is the call's own
        second._tag === "EstimateReverted" ? second : explained(first),
      ),
    ),
  );

const free: Costing["blobs"] = { fee: 0n, maxFee: 0n };

/** The fees of a transaction, and what its blobs cost: now, and at most. */
const priced = Effect.fnUntraced(function* (
  fields: Fields,
  market: Fees.Market,
  maxGasPrice?: bigint,
) {
  const fees = yield* feesOf(fields, market, maxGasPrice);
  return {
    fees,
    blobs: fields.sidecar === undefined ? free : yield* fields.sidecar.cost(fees, fields),
  };
});

/** What a unit of gas costs with these fees: now, and at most. */
const perGas = (fees: Fees.Fees, base: bigint | undefined) => {
  const { gasPrice, maxFeePerGas: cap = gasPrice ?? 0n, maxPriorityFeePerGas: tip = 0n } = fees;
  const isCap = gasPrice !== undefined || base === undefined || base + tip > cap;
  return { price: isCap ? cap : base + tip, cap };
};

/** What one call would use and pay. */
export interface Costing {
  readonly call: Call.Encoded;
  /** What a send needs: the fields that were set, the fees and the gas limit. */
  readonly fields: Fields & { readonly gas: bigint };
  /** The gas it pays for now. */
  readonly used: bigint;
  /** The price of a unit of gas now, and at most. */
  readonly price: bigint;
  readonly cap: bigint;
  /** What its blobs cost beside the gas, now and at most. */
  readonly blobs: Pick<Cost, "fee" | "maxFee">;
}

/**
 * What each call would use and pay, and the contract of `Tx.delegate`, for which the first
 * transaction pays an authorization: what {@link estimate} adds up. `beside` is what else is to be
 * asked of who sends, in the same round trip as the gas.
 */
export const costs = Effect.fnUntraced(function* <A>(
  input: Input,
  given: EstimateOptions | undefined,
  beside: (
    from: Address.Address,
    fields: ReadonlyArray<Fields>,
  ) => Effect.Effect<A, Transport.Error, Transport.Transport>,
) {
  const options: EstimateOptions = merge(yield* Options, given);
  const wrong = wrongMaxima(options);
  if (wrong !== undefined) return yield* wrong;
  const { from: said, fields: asked, maxGasPrice, maxFee } = options;
  const calls: ReadonlyArray<Call.Call<unknown, unknown, unknown>> = Array.isArray(input)
    ? input
    : [input];
  const nowhere = nowhereAmong(calls);
  if (nowhere !== undefined) return yield* nowhere;
  const from = yield* origin(said, calls);
  const misplaced = miscounted(asked, calls.length) ?? shared(asked, calls.length);
  if (misplaced !== undefined) return yield* misplaced;
  const delegating = (yield* Delegating)?.(from, 0);
  const request = {
    ...(asked !== undefined && { fields: asked }),
    ...(delegating !== undefined && { delegate: delegating }),
  };
  const fields = yield* Effect.forEach(ofEach(calls, asked), (each) => sendable(each, request));
  const encoded = yield* Effect.forEach(calls, Call.encode);
  const delegate = delegating?.address;
  const { stateOverride } = yield* Reading;
  const under = delegate === undefined ? stateOverride : delegatedIn(from, delegate, stateOverride);
  // what is measured, and not what is given back: nobody signed the authorization
  const drafts =
    delegate === undefined
      ? fields
      : fields.map((each, index) => (index === 0 ? carrying(each, unsigned(delegate, 0)) : each));
  const chain = chainOf(yield* Transport.Transport)?.id;
  yield* possible(chain, encoded, drafts, options, Layouts.typeOf);
  const runsCode =
    delegate !== undefined || encoded.some(({ to }) => to?.toLowerCase() === from.toLowerCase());
  const market = yield* Fees.market;
  const { gas, prices, others } = yield* Effect.all(
    {
      gas: gasOf(from, encoded, drafts, market, under, runsCode),
      prices: Effect.forEach(fields, (fields) => priced(fields, market, maxGasPrice)),
      others: beside(from, fields),
    },
    { concurrency: "unbounded" },
  ).pipe(
    Effect.catchTag("EstimateReverted", (found) =>
      measured(found, calls, encoded, from, funding(from, under)),
    ),
  );
  // where the limit is what is paid, and it is known: the chain the transport was given for
  const whole = chargesLimit(chain);
  const buys = gas.some(({ code }) => code > 0n) && (yield* ask(getCode(from, "latest"))) === "0x";
  const base = yield* market.base;
  const filled = yield* Fees.fitted(
    gas.map(({ limit }, index) => ({ ...fields[index], ...prices[index]!.fees, gas: limit })),
    fields,
    Effect.succeed(base),
    maxFee,
  );
  const each = gas.map(({ used, code, limit }, index): Costing => ({
    call: encoded[index]!,
    fields: filled[index]!,
    used: whole ? limit : buys ? used + code : used,
    ...perGas(filled[index]!, base),
    blobs: prices[index]!.blobs,
  }));
  return { each, delegate, others };
});

/**
 * The cost of the gas of calls and of their blobs, now and at most, and the fields that hold it
 * there.
 */
export const summed = (each: ReadonlyArray<Costing>): Cost => ({
  fee: each.reduce((total, { used, price, blobs }) => total + used * price + blobs.fee, 0n),
  maxFee: each.reduce(
    (total, { fields, cap, blobs }) => total + fields.gas * cap + blobs.maxFee,
    0n,
  ),
  fields: each.map(({ fields }) => fields),
});

/**
 * Says what the calls cost to send. Sends nothing, and works even when the account cannot pay. `fee`
 * is what they would cost now, and `maxFee` the most they can cost. The `value` of the calls is in
 * neither. Show `maxFee`, then hold the send to it: what gas costs meanwhile changes nothing.
 *
 * ```ts
 * const { maxFee } = yield* Tx.estimate(call);
 * yield* Tx.send(call, { maxFee });
 * ```
 *
 * It is the cost of a transaction that a key signs. The operation of a smart account takes more: neither
 * the number nor the `fields` are for one.
 *
 * Several calls are priced as a transaction each. For a batch from a key, price the call of the
 * account to itself, with `Delegation.simple7702.encode(calls)` as its data.
 *
 * On a chain of the OP Stack it is the cost of the gas alone: `Fee.estimate` of
 * `@ethect/core/op-stack` counts the rest too. The gas limit alone, for one call:
 *
 * ```ts
 * const { fields: [{ gas }] } = yield* Tx.estimate(call);
 * ```
 *
 * The sender is the account that would send: `from`, else the one of `Tx.from`, else the first
 * account of the signer. With `{ from }` no signer is needed. The `fields` that are set are kept,
 * and the node says the rest. With a `sidecar`, the gas of its blobs is in `fee` and in `maxFee`.
 * Fields that do not go together are refused, as a signer with a key refuses them.
 *
 * `Tx.delegate` and `Call.stateOverride` piped around it hold. With `Tx.delegate`, the account runs
 * the code of the delegate, and the authorization is paid. `Tx.delegate` asks for the key of the
 * account, and pricing signs nothing with it: `fields` has no authorization, and the send with
 * `Tx.delegate` signs one. The other options of a read do not reach an estimate,
 * which is made on the latest block.
 *
 * ```text
 * service   Transport, and Sender when no `from` is given
 * RPC       eth_estimateGas for one call, eth_simulateV1 for several, and once more with a
 *           balance as a state override when the node refuses. With `Tx.delegate`, the gas without
 *           the authorization too. Since Glamsterdam, eth_simulateV1 again with the limits found,
 *           and eth_getCode of the account with `Tx.delegate`
 *           eth_getBlockByNumber("latest") and eth_maxPriorityFeePerGas, and eth_blobBaseFee
 *           for a call that carries blobs
 * ```
 */
export const estimate: <
  // One signature, so that the function is read whole where it is given as a value:
  // `call.pipe(Tx.estimate)`.
  const I extends Sendable | ReadonlyArray<Sendable>,
  const O extends EstimateOptions = {},
>(
  calls: I,
  options?: Given<EstimateOptions, O>,
) => Effect.Effect<
  // one call has one set of fields: `const { fields: [{ gas }] } = yield* Tx.estimate(call)`
  Cost<I extends ReadonlyArray<any> ? ReadonlyArray<EstimatedFields> : readonly [EstimatedFields]>,
  // the errors the calls declare
  | Reverted<Reverts<I>>
  // what a type of your own in the calls fails with
  | Fails<I>
  | TxUnsupported
  | SignerError
  | AbiError
  | Transport.Error,
  // who sends is asked of the signer, unless it is given
  Transport.Transport | (O extends { readonly from: Address.Address } ? never : Sender)
> = ((input: Input, given?: EstimateOptions) =>
  Effect.map(
    costs(input, given, () => Effect.void),
    ({ each }) => summed(each),
  )) as never;
