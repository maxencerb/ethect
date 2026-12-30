/**
 * A send that is made once, whatever happens to the program: `submit` and `wait` around a key of a
 * `Tx.Once`. What is written under the key is in once/kept.ts.
 *
 * ```text
 * there is, under the key         then
 *   nothing                       it is claimed, then the signer is asked: once/asking.ts
 *     calls that would be a       → TxUnsupported Atomic: one could be made, and the next one revert
 *     transaction each
 *     a wallet                    "Asked" is there until it answers, and what it gives is written in
 *                                 its place, before the wait. What has a name before it leaves, a
 *                                 batch, an operation or a transaction of a Safe, is there by then
 *       nobody waits any more     the limit or an interruption ended this, and its prompt is open.
 *                                 What it answers is written all the same, while the page or the
 *                                 program is there: what it sent, or nothing once it refused. So it is
 *                                 of a wallet that is asked for these calls. One that pays for a Safe,
 *                                 or that a signer of a program asks, is not heard
 *     a key of the program        "Unsigned" is there until it signs. What it signed is written in its
 *                                 place, and leaves only then
 *     refused: nothing was sent   what is there is removed. So it is when this is interrupted before the
 *                                 signer said that it asks somebody, or that something leaves
 *     the signer did not say      what is there stays, with what it was asked for when that has a name
 *   "Sent"                        nothing is signed: it is waited for. Its bytes, when they are there and
 *                                 the node has them not, are sent again. The operation of a smart
 *                                 account too, "Asked" or "Sent", when no bundler has it
 *       before they leave         what is there takes the id of this run. The one that signed may still
 *                                 be sending its own copy: refused, it would free a key whose payment
 *                                 is on its way. Freed already: nothing leaves, and the key is asked
 *                                 for again
 *     of other calls              → TxUnsupported OtherCalls
 *   "Reverted"                    a Safe is asked first: its owner signed, and that can still run
 *     somebody executed it        it is waited for, as what was sent
 *     its nonce is free           the same one is signed and sent again, at that nonce: one of them runs.
 *                                 What is there stays until it was sent
 *     another one took its nonce  it can never run, once that one is deep enough: these are signed anew
 *     nobody can say              → TxLost Unanswered
 *   "Unsigned"                    nothing was sent, and whoever wrote it may still be about to. Each
 *                                 signs, and one of them finds it there: the others take what that one sent
 *   "Asked"                       → TxLost Unanswered. Somebody looks, and calls `forget`. With what was
 *                                 to leave in it, that is waited for
 *   what cannot be read           → TxLost Unreadable. A later release may have written it: it stays
 *
 * then `onSent` runs              with what was sent, each time it is found there too, and the wait begins
 *                                 when it ends. Not with what a signer was only asked for
 *
 * the wait gives the receipts     what is there stays: asked again, the same receipts. A wallet may
 *                                 forget its batch, or another one be connected: the transactions of
 *                                 a handle are written beside it, and the node gives them then
 *   of the same call, under       two payments alike took one nonce, and the other one was mined. The
 *   another key                   fees of what was mined say it: internal/mark.ts. → TxDropped
 *   nothing of it was made        → TxReverted, TxDropped. It is removed. Of a Safe that says that it can
 *                                 still run, "Reverted" takes its place: internal/runs.ts
 *   anything else                 it stays
 *
 * with a `timeout`                one limit for the plan, the signer and the wait together
 * ```
 *
 * What is under a key is only replaced, or removed, as this run wrote it or read it there: another
 * one may have paid again since. Until the signer has answered, or this gave up, the scope of the claim
 * is open, and others who claim the key wait where the layer can make them.
 *
 * The fibers of one program that ask for a key together share one answer, a refusal too.
 */
import { Duration, Effect, Option } from "effect";
import { randomBytes } from "../crypto/random.ts";
import { type Input, isCalls } from "../internal/calls.ts";
import { merge } from "../internal/merge.ts";
import * as Now from "../internal/now.ts";
import type * as Hash from "../primitives/Hash.ts";
import * as Hex from "../primitives/Hex.ts";
import type { Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import type { TxOnceError } from "./errors.ts";
import { durationOf } from "./limited.ts";
import type { Needs, Refusal } from "./once/asked.ts";
import * as Kept from "./once/kept.ts";
import { made } from "./once/made.ts";
import { Once } from "./once/service.ts";
import { Options } from "./options.ts";
import type { send } from "./send.ts";
import type { Sendable, SendOnceOptions } from "./Tx.ts";
import { besideSend } from "./unsent.ts";
import { checkedDepth } from "./wait/depth.ts";

/** What is left of a time limit that begins here, each time it is asked. */
const leftOf = Effect.fnUntraced(function* (timeout: Duration.Input | undefined) {
  if (timeout === undefined) return Effect.succeed(undefined);
  const end = (yield* Now.now) + Duration.toMillis(yield* durationOf(timeout));
  return Effect.map(Now.now, (now) => Duration.millis(Math.max(0, end - now)));
});

/**
 * Sends calls once under a key, through a double click, a reload or a crash. What was sent under the
 * key already is waited for, and nothing is signed. The key names the payment, an invoice for one,
 * and not the click: other calls under it are not sent, and fail with a `Tx.Unsupported` `OtherCalls`.
 *
 * The receipts are given as `Tx.send` gives them, each time. A key is free again when nothing was
 * sent, or when all of it reverted or was dropped. After a {@link TxLost} with a wallet, somebody
 * looks in it, then {@link forget} frees the key.
 *
 * What reverted from a Safe whose owner signed it can still be executed, by anybody. The next call asks the
 * Safe first: it gives that payment, or sends the same transaction of the Safe again. Only one can run.
 *
 * With a key of the program, what is signed is kept before it leaves: a program that stopped, wherever
 * it did, finds its payment, and sends the same bytes again when the node has them not. So it is with the
 * operation of a smart account, when its bundler has it not.
 *
 * Two payments alike stay two: with no fees given, a signer of this library ends both fees with digits
 * that come from the key. One that lost its nonce to the other fails with a `Tx.Dropped`.
 *
 * `onSent` has what was sent before the wait, to show its hash. It fails nothing, and costs no payment.
 *
 * Several calls are one transaction, or are not sent: `Tx.Unsupported` `Atomic` with a signer that does
 * not run them as one. Give each a key of its own then. A `timeout` is one limit for all of it, and a
 * second call under the key waits for what the first one sent.
 *
 * ```text
 * service   Tx.Once, Sender (a signer), Transport
 * Tx.Once   claim(key). Nothing there: swap with what the signer gave, before the wait
 * RPC       what Tx.submit asks, when nothing is under the key. When its bytes are,
 *           eth_getTransactionByHash. Then what Tx.wait asks
 * ```
 */
export const sendOnce: <
  const I extends Sendable | ReadonlyArray<Sendable>,
  // what `onSent` needs
  Needs = never,
>(
  calls: I,
  options: SendOnceOptions<Needs>,
) => Effect.Effect<
  Effect.Success<ReturnType<typeof send<I>>>,
  Effect.Error<ReturnType<typeof send<I>>> | TransportUnknownChain | TxOnceError,
  // not inferred from what a caller expects, as `Effect.all` does: it would be `any`
  Once | Sender | Transport.Transport | NoInfer<Needs>
> = Effect.fnUntraced(function* (
  input: Input,
  given: SendOnceOptions<any>,
): Effect.fn.Return<any, Refusal | TransportUnknownChain, Once | Needs> {
  const calls = isCalls(input) ? input : [input];
  if (calls.length === 0) return [];
  const once = yield* Once;
  const { timeout, onSent, ...options } = merge<SendOnceOptions<any>>(yield* Options, given);
  // an option that is none says nothing of what was sent under the key before
  yield* besideSend(checkedDepth(options.confirmations));
  const left = yield* besideSend(leftOf(timeout));
  const contents = yield* Kept.contentsOf(calls);
  return yield* Effect.retry(made(once, { ...options, left, contents }, input, onSent), {
    while: (error) => error._tag === "Overtaken",
  });
}) as never;

/**
 * Frees a key of {@link sendOnce} under which nobody knows whether anything was sent: a wallet was
 * asked, and its answer was not kept. It is for a person who looked in their wallet and did not find the
 * payment. The next `Tx.sendOnce` then signs.
 *
 * It waits for a wallet that is being asked now, in this tab or another one, and leaves what that one
 * sends: `Tx.Once.page` and `Tx.Once.stored` can. Over `Tx.Once.make` nobody waits. What was sent is not
 * forgotten: it may still be mined, and `Tx.cancel` takes its place. Nor is what reverted from a Safe and
 * can still run: the next call asks the Safe, and needs nobody.
 *
 * ```text
 * service   Tx.Once
 * ```
 */
export const forget: (key: string) => Effect.Effect<void, TxOnceError, Once> = Effect.fnUntraced(
  function* (key) {
    const once = yield* Once;
    const id = Hex.fromBytes(yield* randomBytes(32)) as Hash.Hash;
    // nothing leaves under it: whoever finds it may sign
    const mark = Kept.toJson({ _tag: "Unsigned", id, calls: id });
    const there = yield* once.claim(key, mark);
    const kept = there === undefined ? undefined : Option.getOrUndefined(Kept.fromJson(there));
    if (there === undefined || kept?._tag === "Unsigned" || kept?._tag === "Asked") {
      yield* once.swap(key, there ?? mark, undefined);
    }
  },
  Effect.scoped,
);
