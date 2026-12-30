/**
 * What is kept of a request, and until when. Its record stays until its time is over, though it was
 * answered: a relay may give a message again, and what was paid once must not be asked for twice.
 */
import { Effect, Result, Schema } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import * as Messages from "../protocol/messages.ts";
import { noted } from "../protocol/noted.ts";
import * as Read from "../protocol/read.ts";
import { collection, nameIn } from "../protocol/store.ts";
import { internal } from "./codes.ts";
import { reads } from "./methods.ts";

export const Written = Schema.Struct({
  topic: Schema.String,
  id: Schema.Union([Schema.Number, Schema.String]),
  chainId: Schema.Int,
  method: Schema.String,
  /** Nothing once it is answered. */
  params: Schema.Unknown,
  /** Seconds since 1970. */
  expiry: Schema.Int,
  /** Milliseconds since 1970: the first to come is the first of `requests`. */
  since: Schema.Int,
  state: Schema.Literals(["waiting", "begun", "done"]),
  /** The answer as it is sent, until the relay has it. */
  answer: Schema.optionalKey(Schema.String),
});
export type Written = typeof Written.Type;

/** The name of a request in the store. An id is a number, or any text the app likes. */
export const nameOf = (topic: string, id: Messages.Id): string =>
  typeof id === "number" ? `${topic}/${id}` : nameIn(topic, id);

/**
 * How long a request that names no time is good for, in seconds. No request is for longer than a
 * week.
 */
const UNTIMED = 24 * 60 * 60;
const LONGEST = 7 * UNTIMED;
/** How long after its time an answer is still sent, in seconds: it may say what was paid. */
export const LATE = 60;

/**
 * When a request is over, in seconds. One that names no time, or one too far ahead, counts from its
 * id, which holds the milliseconds it was made at: counted from now, a relay that gives an old one
 * again would have the person asked twice. The specification asks for five minutes at least: the SDK
 * takes any time that is not over, and so does this.
 */
export const expiryOf = (
  request: { readonly [key: string]: unknown },
  id: Messages.Id,
  now: number,
): number => {
  const named = Read.count(request["expiryTimestamp"]) ?? Read.count(request["expiry"]);
  const written = Math.floor((Messages.orderOf(id) ?? 0) / 1_000_000);
  const made = written > now - 52 * LONGEST && written <= now ? written : now;
  return Math.min(named ?? made + UNTIMED, made + LONGEST);
};

/** The record of a request that is done: its answer, in place of what it asked. */
export const withAnswer = (
  record: Written,
  outcome: Result.Result<unknown, Messages.Refusal>,
): Written => {
  const { id, method } = record;
  const unwritable = `The wallet did what ${method} asks, and its result holds what JSON cannot write`;
  const answer =
    Messages.answer(id, outcome) ?? Messages.answer(id, Result.fail(internal(unwritable)))!;
  return { ...record, params: null, state: "done", answer };
};

/** The requests of a store, and how the end of one is written down. */
export const make = (store: KeyValueStore) => {
  const records = collection(store, "walletconnect/wallet/request/", Written);

  /** What only reads the wallet is not written down. */
  const isKept = ({ method }: Written) => !reads.has(method);

  /**
   * Writes down what came of a request that was begun. If it cannot, its record still says that
   * it was.
   */
  const done = Effect.fnUntraced(function* (
    name: string,
    begun: Written,
    outcome: Result.Result<unknown, Messages.Refusal>,
  ) {
    const record = withAnswer(begun, outcome);
    if (isKept(record)) yield* noted(records.set(name, record));
    return record;
  });

  /**
   * Writes down the answer to a request of which nothing was done. A store that does not take it
   * is to forget the request, or it would be asked again. `false` when it does not do that
   * either.
   */
  const settled = (name: string, record: Written): Effect.Effect<boolean> =>
    isKept(record)
      ? records.set(name, record).pipe(
          Effect.catch((error) =>
            Effect.andThen(Effect.logWarning(error.message, error), records.remove(name)),
          ),
          Effect.as(true),
          Effect.catch((error) => Effect.as(Effect.logWarning(error.message, error), false)),
        )
      : Effect.succeed(true);

  /** The answer to a request the store could not take, of which nothing was done. */
  const unwritten = Effect.fnUntraced(function* (name: string, record: Written) {
    const nothing = withAnswer(
      record,
      Result.fail(internal("The wallet could not write down this request, and did nothing")),
    );
    if (yield* settled(name, nothing)) return nothing;
    const again =
      "The wallet could not write down this request, and has not done it. It may ask its user again when it next starts";
    return withAnswer(record, Result.fail(internal(again)));
  });

  return { ...records, isKept, done, settled, unwritten };
};
