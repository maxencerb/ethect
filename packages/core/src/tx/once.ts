/**
 * A send that is made once, whatever happens to the program: `submit`, `toJson`, `fromJson` and
 * `wait` around a key of a store.
 *
 * ```text
 * the store has, under the key        then
 *   nothing                           "asked" is written, then the signer is asked. What it gives is
 *                                     written in its place, before the wait
 *     several calls as one            the handle is written before the wallet is asked: its id is
 *                                     chosen here, and the wallet can be asked about it later
 *     refused: nothing was sent       the key is removed
 *     the signer did not say          what is written stays
 *   a pending                         nothing is signed: it is waited for
 *   "asked", or what is no pending    → TxLost Unanswered. Somebody looks, and removes the key
 *
 * the wait gives the receipts         the pending stays: asked again, the same receipts
 *   nothing of it was made            → TxReverted, TxDropped. The key is removed
 *   anything else                     what is written stays
 *
 * with a `timeout`                    one limit for the plan, the signer and the wait together. It cuts
 *                                     nothing that is being written, so the store knows what the
 *                                     failure says
 * ```
 *
 * A key is asked for by one fiber at a time, and those that come meanwhile get its answer. A store
 * cannot do that between two processes: the second one finds "asked".
 */
import { Cause, Deferred, Duration, Effect, Exit, Option } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { about } from "../contract/internal/error.ts";
import { randomBytes } from "../crypto/random.ts";
import { lone } from "../internal/beside.ts";
import type { Input } from "../internal/calls.ts";
import { leaves } from "../internal/limit.ts";
import { merge } from "../internal/merge.ts";
import * as Now from "../internal/now.ts";
import { onChain } from "../internal/onChain.ts";
import * as Hex from "../primitives/Hex.ts";
import type * as Receipt from "../rpc/shapes/chain/Receipt.ts";
import { SignerError } from "../signer/errors.ts";
import type { Sender } from "../signer/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import type * as Transport from "../transport/service.ts";
import { isOutcome, TxLost, TxReverted } from "./errors.ts";
import { fromJson, toJson } from "./json.ts";
import { durationOf, limited, timedOut } from "./limited.ts";
import { Options } from "./options.ts";
import { isCalls } from "./plan.ts";
import type { send } from "./send.ts";
import { submit, together } from "./submit.ts";
import type { Failure, Pending, Sendable, SendOnceOptions, Step } from "./Tx.ts";
import { settled } from "./wait.ts";

type Store = KeyValueStore.KeyValueStore;
type Needs = Sender | Transport.Transport;
type Refusal = Failure<unknown> | KeyValueStore.KeyValueStoreError;

/** The options, with what is left of the time limit in the place of the limit. */
interface Asked extends Omit<SendOnceOptions, "timeout"> {
  readonly left: Effect.Effect<Duration.Duration | undefined>;
}

/** What is left of a time limit that begins here, each time it is asked. */
const leftOf = Effect.fnUntraced(function* (timeout: Duration.Input | undefined) {
  if (timeout === undefined) return Effect.succeed(undefined);
  const end = (yield* Now.now) + Duration.toMillis(yield* durationOf(timeout));
  return Effect.map(Now.now, (now) => Duration.millis(Math.max(0, end - now)));
});

/** What is under a key from before the signer is asked, until it says what it sent. */
const ASKED = "asked";

/** What a store refuses once the signer was asked is logged: what it holds is safe as it is. */
const later = (key: string, write: Effect.Effect<void, KeyValueStore.KeyValueStoreError>) =>
  Effect.catch(write, () =>
    Effect.logWarning(
      `The store refused what became of "${key}": Tx.sendOnce signs nothing under that key until it is removed`,
    ),
  );

/** Somebody has to look: nothing says whether the signer sent it. */
const unsure = (key: string) =>
  new TxLost({
    reason: { _tag: "Unanswered" },
    receipts: [],
    cause: new SignerError({
      reason: { _tag: "Unknown" },
      message: `The signer was asked for "${key}" already, and what it answered was not kept: the program stopped before, or it is being asked now. Once somebody looked and it was not sent, remove that key from the store to send again`,
    }),
  });

/** Asks the signer once, and writes what it gives before anybody waits for it. */
const asking = (
  store: Store,
  { key, left, ...options }: Asked,
  input: Input,
): Effect.Effect<Pending, Refusal, Needs> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const forget = later(key, store.remove(key));
      yield* store.set(key, ASKED);
      const planned: Effect.Effect<Step<unknown, unknown>, Failure<unknown>, Needs> = together(
        input,
        options,
      );
      // nobody was asked for a signature yet
      const planning = limited(planned, yield* left, (reached) => Effect.fail(timedOut(reached)));
      const step = yield* Effect.onError(restore(planning), () => forget);
      const id = Hex.fromBytes(yield* randomBytes(32));
      if (step.atomic && step.calls.length > 1) {
        const { from, chainId } = step;
        const handle: Pending = { _tag: "Handle", kind: "eip5792", id, from, chainId };
        yield* later(key, store.set(key, toJson(handle)));
      }
      const timeout = yield* left;
      const submitted = submit(step, {
        ...options,
        id,
        ...(timeout && { timeout }),
      }) as Effect.Effect<Pending, Failure<unknown>, Needs>;
      return yield* restore(submitted).pipe(
        Effect.tap((pending) => later(key, store.set(key, toJson(pending)))),
        Effect.tapError((error) => {
          if (error._tag === "TxPartial") return Effect.void;
          if (error._tag !== "TxLost") return forget;
          const { pending } = error;
          return pending === undefined ? Effect.void : later(key, store.set(key, toJson(pending)));
        }),
      );
    }),
  );

/** What is under the key, or what the signer gives when there is nothing. */
const kept = Effect.fnUntraced(function* (
  store: Store,
  options: Asked,
  input: Input,
): Effect.fn.Return<Pending, Refusal, Needs> {
  const text = yield* store.get(options.key);
  if (text === undefined) return yield* asking(store, options, input);
  return yield* Option.match(fromJson(text), {
    onNone: () => Effect.fail(unsure(options.key)),
    onSome: Effect.succeed,
  });
});

/** How the one that asks for a key ended. Nothing when it gave up: whoever waits looks itself. */
type Answer = Deferred.Deferred<Exit.Exit<Pending, Refusal> | undefined>;

/** Whether it was cut, or its time was over: that is about itself, and not about the key. */
const gaveUp = (exit: Exit.Exit<Pending, Refusal>): boolean =>
  Exit.hasInterrupts(exit) ||
  (Exit.isFailure(exit) &&
    exit.cause.reasons.some(
      (reason) =>
        Cause.isFailReason(reason) &&
        (reason.error._tag === "SignerError" || reason.error._tag === "TxLost") &&
        reason.error.reason._tag === "TimedOut",
    ));

/** The answers that are on their way, by store and key. */
const going = new WeakMap<Store, Map<string, Answer>>();

/** The same for whoever asks for a key while another fiber does: one of them looks and signs. */
const alone = (
  store: Store,
  options: Asked,
  input: Input,
): Effect.Effect<Pending, Refusal, Needs> =>
  Effect.uninterruptibleMask((restore) =>
    Effect.suspend(() => {
      const all = going.get(store) ?? new Map<string, Answer>();
      going.set(store, all);
      const { key, left } = options;
      const there = all.get(key);
      if (there !== undefined) {
        // the other one may have it signed after this one gave up
        const heard = Effect.andThen(leaves("unnamed"), Deferred.await(there));
        return Effect.flatMap(left, (left) =>
          restore(limited(heard, left, (reached) => Effect.fail(timedOut(reached)))),
        ).pipe(Effect.flatMap((exit) => exit ?? restore(alone(store, options, input))));
      }
      const answer: Answer = Deferred.makeUnsafe();
      all.set(key, answer);
      return Effect.onExit(restore(kept(store, options, input)), (exit) => {
        all.delete(key);
        return Deferred.succeed(answer, gaveUp(exit) ? undefined : exit);
      });
    }),
  );

/** Whether a failure of a wait leaves nothing that was made: the calls may be signed again. */
const isUndone = (error: Failure<unknown> | TransportUnknownChain): boolean =>
  isOutcome(error) && error.receipts.every(({ status }) => status === "reverted");

/**
 * Sends calls once under a key, through a double click, a reload or a crash. What is under the key
 * in the `KeyValueStore` was sent already: it is waited for, and nothing is signed. The key names the
 * payment, an invoice for one, and not the click: under a key, other calls are not sent.
 *
 * The receipts are given as `Tx.send` gives them, each time. A key is free again when nothing was
 * sent, or when all of it reverted or was dropped. After a {@link TxLost}, somebody looks in the
 * wallet, then removes the key from the store to send again.
 *
 * The calls take one signature. Several that the signer does not take as one are
 * `Tx.Unsupported` `Atomic`. A `timeout` is one limit for all of it, and a second call under the key
 * waits for what the first one sent.
 *
 * ```text
 * service   KeyValueStore, Sender (a signer), Transport
 * store     get(key). Nothing there: set(key) before the signer is asked, and again with its answer
 * RPC       what Tx.submit asks, when nothing is under the key. Then what Tx.wait asks
 * ```
 */
export const sendOnce: <const I extends Sendable | ReadonlyArray<Sendable>>(
  calls: I,
  options: SendOnceOptions,
) => Effect.Effect<
  Effect.Success<ReturnType<typeof send<I>>>,
  | Effect.Error<ReturnType<typeof send<I>>>
  | TransportUnknownChain
  | KeyValueStore.KeyValueStoreError,
  KeyValueStore.KeyValueStore | Sender | Transport.Transport
> = Effect.fnUntraced(function* (
  input: Input,
  given: SendOnceOptions,
): Effect.fn.Return<any, Refusal | TransportUnknownChain, KeyValueStore.KeyValueStore | Needs> {
  const calls = isCalls(input) ? input : [input];
  if (calls.length === 0) return [];
  const store = yield* KeyValueStore.KeyValueStore;
  const { timeout, ...options } = merge<SendOnceOptions>(yield* Options, given);
  const left = yield* leftOf(timeout);
  const pending = yield* alone(store, { ...options, left }, input);
  const waiting = Effect.andThen(
    onChain(pending.chainId, `What was sent for "${options.key}"`, "wait for it"),
    settled(pending, { calls }, options),
  );
  const receipts: ReadonlyArray<Receipt.Receipt> = yield* limited(
    waiting,
    yield* left,
    ({ receipts }) => Effect.fail(timedOut({ left: pending, receipts })),
  ).pipe(
    Effect.mapError((error) => {
      // it was sent, and nobody answers any more: not a failure that says nothing was
      if (
        error._tag === "RpcError" ||
        error._tag === "TransportError" ||
        error._tag === "SignerError"
      ) {
        return new TxLost({
          reason: { _tag: "Unanswered" },
          pending,
          receipts: [],
          cause: error,
        });
      }
      return error instanceof TxReverted
        ? about(lone(error, calls.length === 1), calls[error.call ?? -1])
        : error;
    }),
    Effect.tapError((error) =>
      isUndone(error) ? later(options.key, store.remove(options.key)) : Effect.void,
    ),
  );
  return isCalls(input) ? receipts : receipts[0];
}) as never;
