/**
 * What calls cost to send, before they are sent.
 *
 * ```text
 * the gas    one call        eth_estimateGas(call)
 *            several         eth_simulateV1(calls): each sees the ones before it
 *            and Tx.GasMargin on it, for the limit
 *            a limit is set  that limit, and nothing is asked for that call
 *   refused, or reverted without a word
 *                            the same once more, with a balance that pays anything as a state
 *                            override. It is what says the cost to an account that cannot pay
 *   refused again            the first refusal: a node that takes no override
 * the fees   eth_getBlockByNumber("latest"), eth_maxPriorityFeePerGas: as a local key fills them
 * ```
 *
 * With `Tx.delegate`, the account has the code of the delegate as a state override, and the first
 * transaction an authorization that nobody signed, which costs what a signed one does.
 *
 * The account's own balance comes first: a call may read it, and what it costs depends on it.
 */
import { Effect } from "effect";
import * as Call from "../call/Call.ts";
import { funding } from "../call/batching/aggregate.ts";
import { Options as Reading } from "../call/read.ts";
import type * as Fn from "../contract/Fn.ts";
import { delegatedIn } from "../delegation/code.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { Input } from "../internal/calls.ts";
import { chainOf } from "../internal/chain.ts";
import { chargesLimit } from "../internal/chargesLimit.ts";
import { miscounted, set, uncreatable } from "../internal/fields.ts";
import { merge } from "../internal/merge.ts";
import * as Address from "../primitives/Address.ts";
import type * as StateOverride from "../rpc/shapes/execution/StateOverride.ts";
import type { SignerError } from "../signer/errors.ts";
import type * as Estimate from "../signer/Estimate.ts";
import { carrying, unsigned } from "../signer/local/authorizations.ts";
import * as Fees from "../signer/local/fees.ts";
import * as Gas from "../signer/local/gas.ts";
import { explained } from "../signer/unsent.ts";
import * as Transport from "../transport/service.ts";
import type { TxReverted, TxUnsupported } from "./errors.ts";
import { Delegating, Options } from "./options.ts";
import type { Cost, EstimateOptions, Fields } from "./Tx.ts";
import { measured } from "./why.ts";

/** What a node says of an account it would not run the calls for: a refusal, or a revert that says nothing. */
const mayBeFunds = (error: Estimate.Reverted | TxUnsupported | Transport.Error): boolean =>
  error._tag === "RpcError" || (error._tag === "EstimateReverted" && (error.data ?? "0x") === "0x");

/** The gas of each call, whether or not the account can pay for it. */
const gasOf = (
  from: Address.Address,
  calls: ReadonlyArray<Call.Encoded>,
  fields: ReadonlyArray<Fields>,
  { blockGas }: Fees.Market,
  under: StateOverride.StateOverride | undefined,
) =>
  Gas.measure(from, calls, fields, blockGas, under).pipe(
    Effect.catchIf(mayBeFunds, (first) =>
      Effect.mapError(Gas.measure(from, calls, fields, blockGas, funding(from, under)), (second) =>
        // with the balance out of the way, a revert is the call's own
        second._tag === "EstimateReverted" ? second : explained(first),
      ),
    ),
  );

/** What a transaction pays for one unit of gas: now, and at most. */
const priced = Effect.fnUntraced(function* (fields: Fields, market: Fees.Market) {
  const fees = yield* Fees.of(fields, market);
  if (fees.gasPrice !== undefined) return { fees, price: fees.gasPrice, cap: fees.gasPrice };
  const { maxFeePerGas: cap = 0n, maxPriorityFeePerGas: tip = 0n } = fees;
  const base = yield* market.base;
  return { fees, price: base === undefined || base + tip > cap ? cap : base + tip, cap };
});

/**
 * Says what the calls cost to send. Sends nothing, needs no signer, and works even when the account
 * cannot pay. `fee` is what they would cost now, `maxFee` the most they can cost, and
 * `fields` what a send needs to stay under it: `Tx.send(calls, { fields })`. The `value` of the
 * calls is in neither. Several calls are priced as a transaction each. For a batch from a key, price
 * the call of the account to itself, with `Delegation.simple7702.encode(calls)` as its data.
 *
 * The sender is `from`, else the one of `Tx.from`, else the zero address. The `fields` that are
 * set are kept, and the node says the rest.
 *
 * `Tx.delegate` and `Call.stateOverride` piped around it hold. With `Tx.delegate`, the account runs
 * the code of the delegate, and the authorization is paid. `fields` has none, since nobody signed
 * one: the send with `Tx.delegate` does. The other options of a read do not reach an estimate,
 * which is made on the latest block.
 *
 * ```text
 * service   Transport
 * RPC       eth_estimateGas for one call, eth_simulateV1 for several, and once more with a
 *           balance as a state override when the node refuses.
 *           eth_getBlockByNumber("latest") and eth_maxPriorityFeePerGas
 * ```
 */
export const estimate: <
  // One signature, so that the function is read whole where it is given as a value:
  // `call.pipe(Tx.estimate)`.
  const I extends
    | Call.Call<any, any, any>
    | Call.Write<any, any, any, any>
    | ReadonlyArray<Call.Call<any, any, any> | Call.Write<any, any, any, any>>,
>(
  calls: I,
  options?: EstimateOptions,
) => Effect.Effect<
  Cost,
  // the errors the calls declare
  | TxReverted<
      (I extends ReadonlyArray<infer C> ? C : I) extends infer U
        ? U extends { readonly data: Fn.Data<any, infer E, any, any> }
          ? E
          : never
        : never
    >
  // what a type of your own in the calls fails with
  | ((I extends ReadonlyArray<infer C> ? C : I) extends infer U
      ? U extends { readonly data: Fn.Data<any, any, any, infer F> }
        ? F
        : never
      : never)
  | TxUnsupported
  | SignerError
  | AbiError
  | Transport.Error,
  Transport.Transport
> = Effect.fnUntraced(function* (input: Input, given?: EstimateOptions) {
  const { from = Address.zero, fields: asked }: EstimateOptions = merge(yield* Options, given);
  const calls: ReadonlyArray<Call.Call<unknown, unknown, unknown>> = Array.isArray(input)
    ? input
    : [input];
  const miscounts = miscounted(asked, calls.length);
  if (miscounts !== undefined) return yield* miscounts;
  const fields = calls.map((_, index) => set(Array.isArray(asked) ? asked[index] : asked));
  const encoded = yield* Effect.forEach(calls, Call.encode);
  const delegate = (yield* Delegating)?.(from, 0).address;
  const { stateOverride } = yield* Reading;
  const under = delegate === undefined ? stateOverride : delegatedIn(from, delegate, stateOverride);
  // what is measured, and not what is given back: nobody signed the authorization
  const drafts =
    delegate === undefined
      ? fields
      : fields.map((each, index) => (index === 0 ? carrying(each, unsigned(delegate, 0)) : each));
  const refused = encoded.flatMap((call, index) => uncreatable(call, drafts[index]) ?? []);
  if (refused.length > 0) return yield* refused[0]!;
  const chain = chainOf(yield* Transport.Transport)?.id;
  yield* Gas.measurable(chain, fields);
  const market = yield* Fees.market;
  const { gas, prices } = yield* Effect.all(
    {
      gas: gasOf(from, encoded, drafts, market, under),
      prices: Effect.forEach(fields, (fields) => priced(fields, market)),
    },
    { concurrency: "unbounded" },
  ).pipe(
    Effect.catchTag("EstimateReverted", (found) =>
      measured(found, calls, encoded, from, funding(from, under)),
    ),
  );
  // where the limit is what is paid, and it is known: the chain the transport was given for
  const whole = chargesLimit(chain);
  const sum = (of: (gas: Gas.Measured, price: (typeof prices)[number]) => bigint) =>
    gas.reduce((total, each, index) => total + of(each, prices[index]!), 0n);
  return {
    fee: sum(({ used, limit }, { price }) => (whole ? limit : used) * price),
    maxFee: sum(({ limit }, { cap }) => limit * cap),
    fields: gas.map(({ limit }, index) => ({
      ...fields[index],
      ...prices[index]!.fees,
      gas: limit,
    })),
  };
}) as never;
