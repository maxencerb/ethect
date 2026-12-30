/**
 * What is kept of a request, and until when. Its record stays until its time is over, though it was
 * answered: a relay may give a message again, and what was paid once must not be asked for twice.
 */
import { Result, Schema } from "effect";
import * as Messages from "../protocol/messages.ts";
import * as Read from "../protocol/read.ts";
import { nameIn } from "../protocol/store.ts";
import { internal } from "./codes.ts";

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
