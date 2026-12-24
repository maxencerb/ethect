/**
 * All of it, as a loop over the other three:
 *
 * ```text
 * steps = Tx.plan(calls, options)
 * for each step
 *   pending  = Tx.submit(step, options)
 *   receipts = Tx.wait(pending, { confirmations, errors: Err.of(step.calls) }), where the errors
 *              of the call that reverted come first
 *              without its check of the chain: the step was submitted on this transport
 *
 * One rule on top. Under batch "auto", a step of several calls that the signer does not take
 * together (TxUnsupported "atomic" or "upgradeRejected"), or whose gas is only measured one call
 * at a time ("gas"), is planned again with batch "never", and the loop goes on with those steps.
 * Any other refusal ends the send, and nothing went out: the signer would refuse a call alone
 * too, once those before it are sent.
 * ```
 */
import { Effect } from "effect";
import type * as Call from "../call/Call.ts";
import type * as Fn from "../contract/Fn.ts";
import { about } from "../contract/internal/error.ts";
import type { Input } from "../internal/calls.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import type { Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import { TxDropped, TxReverted, TxUnsupported } from "./errors.ts";
import { lone } from "../internal/beside.ts";
import { merge } from "../internal/merge.ts";
import { Delegating, Options } from "./options.ts";
import { isCalls, plan } from "./plan.ts";
import { submit } from "./submit.ts";
import type { Failure, Fields, SendOptions, Step } from "./Tx.ts";
import { settled } from "./wait.ts";

/** What sending needs: a signer that sends, a node to follow what was sent. */
type Needs = Sender | Transport.Transport;

/** Where the first call of a step is among those sent, and how many are sent. */
interface Place {
  readonly first: number;
  readonly of: number;
}

/** The transaction fields of the calls of one step: a list has one set per call sent. */
const fieldsOf = (
  fields: Fields | ReadonlyArray<Fields> | undefined,
  first: number,
  { calls }: Step<unknown, unknown>,
) => (Array.isArray(fields) ? fields.slice(first, first + calls.length) : fields);

/**
 * What a failure holds, as the plain data it was made of: every field, whichever they are.
 * Its `cause` is read by name: an `Error` keeps that one out of the keys it lists.
 */
const held = <Fields>(error: Error): Fields =>
  ({
    ...Object.fromEntries(Object.entries(error)),
    ...(error.cause !== undefined && { cause: error.cause }),
  }) as Fields;

/**
 * The failure of one signature, as a failure of the whole send: its call is counted from the
 * first call sent, and its receipts come after those of the signatures before it. It names the
 * call at its place in the `step`, also where a signer of your own made the failure. Whatever
 * else the failure holds, it keeps.
 */
const placed =
  (
    { calls }: Step<unknown, unknown>,
    { first, of }: Place,
    before: ReadonlyArray<Receipt.Receipt>,
  ) =>
  <E>(error: E): E => {
    if (error instanceof TxReverted) {
      const fields = held<ConstructorParameters<typeof TxReverted<unknown>>[0]>(error);
      const call = fields.call === undefined ? {} : { call: first + fields.call };
      const receipts = [...before, ...fields.receipts];
      const failure = lone(new TxReverted({ ...fields, ...call, receipts }), of === 1);
      return about(failure, calls[fields.call ?? -1]) as E;
    }
    if (error instanceof TxDropped) {
      const fields = held<ConstructorParameters<typeof TxDropped>[0]>(error);
      return new TxDropped({ ...fields, receipts: [...before, ...fields.receipts] }) as E;
    }
    return error;
  };

/**
 * One signature, and its receipts, added to those of the send.
 */
const sign = Effect.fnUntraced(
  function* (
    options: SendOptions,
    receipts: Array<Receipt.Receipt>,
    step: Step<unknown, unknown>,
    place: Place,
  ) {
    const { confirmations, fields: set } = options;
    const fields = fieldsOf(set, place.first, step);
    const submitted = submit(step, { ...options, ...(fields && { fields }) });
    // the account delegates once: in the first transaction
    const pending = yield* place.first === 0
      ? submitted
      : Effect.provideService(submitted, Delegating, undefined);
    const depth = confirmations === undefined ? {} : { confirmations };
    // on the transport it was just submitted on: the chain is not compared again
    receipts.push(...(yield* settled(pending, { calls: step.calls }, depth)));
  },
  // the receipts of the signatures before it, as they are when this one is asked for
  (signed, _options, receipts, step, place) =>
    Effect.mapError(signed, placed(step, place, [...receipts])),
);

/** The reasons that mean "not together": each call may still go alone. */
const APART: ReadonlySet<TxUnsupported["reason"]> = new Set(["atomic", "upgradeRejected", "gas"]);

/**
 * The one rule: calls the signer refuses to take together are planned again, one each. Any other
 * refusal is of a call, and would be the same alone.
 */
const signOrSplit = (
  options: SendOptions,
  receipts: Array<Receipt.Receipt>,
  step: Step<unknown, unknown>,
  place: Place,
): Effect.Effect<void, unknown, Needs> =>
  (options.batch ?? "auto") !== "auto" || step.calls.length < 2
    ? sign(options, receipts, step, place)
    : Effect.catchIf(
        sign(options, receipts, step, place),
        (error) => error instanceof TxUnsupported && APART.has(error.reason),
        () =>
          Effect.flatMap(plan(step.calls, { batch: "never", from: step.from }), (each) =>
            run(options, receipts, each, place),
          ),
      );

/** Each step in turn: one is signed once the one before it is in a block. */
const run = Effect.fnUntraced(function* (
  options: SendOptions,
  receipts: Array<Receipt.Receipt>,
  steps: ReadonlyArray<Step<unknown, unknown>>,
  { first, of }: Place,
) {
  let at = first;
  for (const step of steps) {
    yield* signOrSplit(options, receipts, step, { first: at, of });
    at += step.calls.length;
  }
});

/**
 * Sends calls and waits until they are in a block: the verb to start with. It is `plan`, then
 * `submit` and `wait` for each signature. A call is what a contract gives,
 * `Erc20(USDC).transfer(to, amount)`, sent with `.pipe(Tx.send)`, a list of them, raw bytes, or
 * ether alone, `{ to, value }`. `value` goes only with a payable function (`Tx.value`), raw bytes
 * or no data. Its options are its second argument, or piped after it: `Tx.confirmations`,
 * `Tx.batch`, `Tx.from`, `Tx.capabilities`, `Tx.fields`. The argument wins.
 *
 * A transaction the node or the wallet refuses is a `Signer.Error`, and its `reason` says why:
 * `"InsufficientFunds"`, `"FeeTooLow"`, `"RequestPending"`, … It is never the `RpcError` reason of
 * the same name, whatever completion offers to `Effect.catchReason("RpcError", …)`.
 *
 * ```text
 * service   Sender (a signer), Transport
 * RPC       what the signer sends (eth_sendRawTransaction, or wallet_sendCalls), then
 *           eth_getTransactionReceipt until each is in a block
 * ```
 */
export const send: <
  // One signature, so that the function is read whole where it is given as a value:
  // `call.pipe(Tx.send)`. One call gives one receipt, a list gives a list. A write and a
  // deployment are named beside the other calls: one whose mutability is a type parameter is
  // a call too.
  const I extends
    | Call.Call<any, any, any>
    | Call.Write<any, any, any, any>
    | Call.Creation<any, any, any>
    | ReadonlyArray<
        Call.Call<any, any, any> | Call.Write<any, any, any, any> | Call.Creation<any, any, any>
      >,
>(
  calls: I,
  options?: SendOptions,
) => Effect.Effect<
  I extends ReadonlyArray<unknown> ? ReadonlyArray<Receipt.Receipt> : Receipt.Receipt,
  Failure<
    (I extends ReadonlyArray<infer C> ? C : I) extends infer U
      ? U extends { readonly data: Fn.Data<any, infer E, any, any> }
        ? E
        : never
      : never,
    (I extends ReadonlyArray<infer C> ? C : I) extends infer U
      ? U extends { readonly data: Fn.Data<any, any, any, infer F> }
        ? F
        : never
      : never
  >,
  Sender | Transport.Transport
> = Effect.fnUntraced(function* (
  input: Input,
  given?: SendOptions,
): Effect.fn.Return<any, unknown, Needs> {
  const options = merge(yield* Options, given);
  const receipts: Array<Receipt.Receipt> = [];
  const of = isCalls(input) ? input.length : 1;
  yield* run(options, receipts, yield* plan(input, options), { first: 0, of });
  return isCalls(input) ? receipts : receipts[0];
  // what it gives and fails with is said by the signature
}) as never;
