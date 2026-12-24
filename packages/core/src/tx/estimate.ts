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
 * The account's own balance comes first: a call may read it, and what it costs depends on it.
 */
import { Effect } from "effect";
import * as Call from "../call/Call.ts";
import { funding } from "../call/batching/aggregate.ts";
import type * as Fn from "../contract/Fn.ts";
import type { AbiError } from "../errors/AbiError.ts";
import type { Input } from "../internal/calls.ts";
import { chainOf } from "../internal/chain.ts";
import { chargesLimit } from "../internal/chargesLimit.ts";
import { set } from "../internal/fields.ts";
import { merge } from "../internal/merge.ts";
import * as Address from "../primitives/Address.ts";
import type { SignerError } from "../signer/errors.ts";
import type * as Estimate from "../signer/Estimate.ts";
import * as Fees from "../signer/local/fees.ts";
import * as Gas from "../signer/local/gas.ts";
import { explained } from "../signer/unsent.ts";
import * as Transport from "../transport/service.ts";
import type { TxReverted, TxUnsupported } from "./errors.ts";
import { Options } from "./options.ts";
import type { Cost, EstimatedFields, EstimateOptions, Fields } from "./Tx.ts";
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
) =>
  Gas.measure(from, calls, fields, blockGas).pipe(
    Effect.catchIf(mayBeFunds, (first) =>
      Effect.mapError(Gas.measure(from, calls, fields, blockGas, funding(from)), (second) =>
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
}

/** What each call would use and pay, and from whom: what {@link estimate} adds up. */
export const costs = Effect.fnUntraced(function* (input: Input, given?: EstimateOptions) {
  const { from = Address.zero, fields: asked }: EstimateOptions = merge(yield* Options, given);
  const calls: ReadonlyArray<Call.Call<unknown, unknown, unknown>> = Array.isArray(input)
    ? input
    : [input];
  const fields = calls.map((_, index) => set(Array.isArray(asked) ? asked[index] : asked));
  const encoded = yield* Effect.forEach(calls, Call.encode);
  const chain = chainOf(yield* Transport.Transport)?.id;
  yield* Gas.measurable(chain, fields);
  const market = yield* Fees.market;
  const { gas, prices } = yield* Effect.all(
    {
      gas: gasOf(from, encoded, fields, market),
      prices: Effect.forEach(fields, (fields) => priced(fields, market)),
    },
    { concurrency: "unbounded" },
  ).pipe(
    Effect.catchTag("EstimateReverted", (found) =>
      measured(found, calls, encoded, from, funding(from)),
    ),
  );
  // where the limit is what is paid, and it is known: the chain the transport was given for
  const whole = chargesLimit(chain);
  const each = gas.map(({ used, limit }, index): Costing => {
    const { fees, price, cap } = prices[index]!;
    return {
      call: encoded[index]!,
      fields: { ...fields[index], ...fees, gas: limit },
      used: whole ? limit : used,
      price,
      cap,
    };
  });
  return { from, each };
});

/** The cost of the gas of calls, now and at most, and the fields that hold it there. */
export const summed = (each: ReadonlyArray<Costing>): Cost => ({
  fee: each.reduce((total, { used, price }) => total + used * price, 0n),
  maxFee: each.reduce((total, { fields, cap }) => total + fields.gas * cap, 0n),
  fields: each.map(({ fields }) => fields),
});

/**
 * Says what the calls cost to send. Sends nothing, needs no signer, and works even when the account
 * cannot pay. `fee` is what they would cost now, `maxFee` the most they can cost, and
 * `fields` what a send needs to stay under it: `Tx.send(calls, { fields })`. The `value` of the
 * calls is in neither. On a chain of the OP Stack it is the cost of the gas alone: `Fee.estimate`
 * of `@ethect/core/op-stack` counts the rest too. The gas limit alone, for one call:
 *
 * ```ts
 * const { fields: [{ gas }] } = yield* Tx.estimate(call, { from });
 * ```
 *
 * The sender is `from`, else the one of `Tx.from`, else the zero address. The `fields` that are
 * set are kept, and the node says the rest.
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
  // one call has one set of fields: `const { fields: [{ gas }] } = yield* Tx.estimate(call)`
  Cost<I extends ReadonlyArray<any> ? ReadonlyArray<EstimatedFields> : readonly [EstimatedFields]>,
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
> = ((input: Input, given?: EstimateOptions) =>
  Effect.map(costs(input, given), ({ each }) => summed(each))) as never;
