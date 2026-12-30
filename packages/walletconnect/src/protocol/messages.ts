/**
 * The JSON-RPC messages two sides send each other, inside the envelopes.
 *
 * | Method                | Tag         | Kept by the relay | Wakes a phone |
 * | --------------------- | ----------- | ----------------- | ------------- |
 * | `wc_sessionPropose`   | 1100        | 5 minutes         | yes           |
 * | `wc_sessionSettle`    | 1102        | 5 minutes         |               |
 * | `wc_sessionUpdate`    | 1104        | 1 day             |               |
 * | `wc_sessionExtend`    | 1106        | 1 day             |               |
 * | `wc_sessionRequest`   | 1108        | 15 minutes        | yes           |
 * | `wc_sessionEvent`     | 1110        | 5 minutes         | yes           |
 * | `wc_sessionDelete`    | 1112        | 1 day             |               |
 * | `wc_sessionPing`      | 1114        | 1 day             |               |
 * | the answer to one     | the next    | as long           |               |
 * | a proposal refused    | 1120, 1121  | 5 minutes         |               |
 * | anything else         | 0           | 1 day             |               |
 *
 * The times are those of the SDK. The specification has 5 minutes for a request, and 30 seconds for
 * a ping: a phone that is in a pocket takes longer.
 *
 * The tag is all the relay knows of a message. A reader goes by the method, never by the tag.
 */
import { Data, Option, Result, Schema } from "effect";
import * as Read from "./read.ts";
import { visible } from "./visible.ts";

/** How a message is handed to the relay. */
export interface Posting {
  readonly tag: number;
  /** Seconds. */
  readonly ttl: number;
  readonly prompt: boolean;
}

const MINUTES = 60;
const DAY = 24 * 60 * MINUTES;

/** How long a code waits for a wallet, and a proposal for its answer. */
export const PROPOSAL_TTL = 5 * MINUTES;
/** How long a wallet has to answer a request. */
export const REQUEST_TTL = 15 * MINUTES;
/** How long a session lasts, unless the wallet extends it. */
export const SESSION_TTL = 7 * DAY;

const postings: Readonly<Record<string, Posting>> = {
  wc_pairingDelete: { tag: 1000, ttl: DAY, prompt: false },
  wc_pairingPing: { tag: 1002, ttl: 30, prompt: false },
  wc_sessionPropose: { tag: 1100, ttl: PROPOSAL_TTL, prompt: true },
  wc_sessionSettle: { tag: 1102, ttl: PROPOSAL_TTL, prompt: false },
  wc_sessionUpdate: { tag: 1104, ttl: DAY, prompt: false },
  wc_sessionExtend: { tag: 1106, ttl: DAY, prompt: false },
  wc_sessionRequest: { tag: 1108, ttl: REQUEST_TTL, prompt: true },
  wc_sessionEvent: { tag: 1110, ttl: PROPOSAL_TTL, prompt: true },
  wc_sessionDelete: { tag: 1112, ttl: DAY, prompt: false },
  wc_sessionPing: { tag: 1114, ttl: DAY, prompt: false },
};

const other: Posting = { tag: 0, ttl: DAY, prompt: false };

/** How a request of a method is, when it is one of these: the name is the other side's to choose. */
const postingOf = (method: string): Posting | undefined =>
  Object.hasOwn(postings, method) ? postings[method] : undefined;

/** How a request of a method is handed to the relay. */
export const asking = (method: string): Posting => postingOf(method) ?? other;

/**
 * How the answer to a request of a method is. A proposal that is refused has tags of its own: one
 * for the no of a person, and one for that of the wallet itself.
 */
export const answering = (method: string, refusal?: Refusal): Posting => {
  const asked = postingOf(method);
  if (asked === undefined) return other;
  const { ttl } = asked;
  if (method === "wc_sessionPropose" && refusal !== undefined) {
    return { tag: refusal.code === rejected.code ? 1120 : 1121, ttl, prompt: false };
  }
  return { tag: asked.tag + 1, ttl, prompt: false };
};

/** The code and the words a request is refused with. A wallet may leave out both. */
export class Refusal extends Data.TaggedError("Refusal")<{
  readonly code?: number;
  readonly message: string;
  readonly data?: unknown;
}> {}

/** A person's no to a proposal. */
export const rejected = new Refusal({ code: 5000, message: "User rejected." });

/** The answer to an app that changes what is in a session. */
export const notYours = new Refusal({
  code: 3003,
  message: "Unauthorized update request: the wallet decides what is in a session",
});

/** The answer to a change whose id is no whole number: it has no place among those applied. */
export const unordered = {
  update: new Refusal({
    code: 1003,
    message: "Invalid update request: its id is no whole number.",
  }),
  extend: new Refusal({
    code: 1004,
    message: "Invalid extend request: its id is no whole number.",
  }),
};

export type Id = number | string;

export interface Request {
  readonly _tag: "Request";
  readonly id: Id;
  readonly method: string;
  readonly params: unknown;
}

export interface Answer {
  readonly _tag: "Answer";
  readonly id: Id;
  readonly outcome: Result.Result<unknown, Refusal>;
}

export type Message = Request | Answer;

/** A message as the text to seal, or `undefined` when it holds what JSON cannot write: a bigint. */
const write = (message: object): string | undefined =>
  Option.getOrUndefined(Option.liftThrowable(JSON.stringify)({ jsonrpc: "2.0", ...message }));

export const request = (id: Id, method: string, params: unknown): string | undefined =>
  write({ id, method, params });

export const answer = (id: Id, outcome: Result.Result<unknown, Refusal>): string | undefined =>
  write(
    Result.match(outcome, {
      // a result that is nothing is `null`: left out, the message would be no answer
      onSuccess: (result) => ({ id, result: result ?? null }),
      onFailure: ({ code, message, data }) => ({
        id,
        error: { code: code ?? -32000, message, ...(data === undefined ? {} : { data }) },
      }),
    }),
  );

/** An error as a peer sends it: some wallets answer `{}`. */
const errorOf = Read.reading(
  Schema.Struct({
    code: Read.field(Schema.Int),
    message: Read.field(Schema.String),
    data: Read.field(Schema.Unknown),
  }),
);
const refusalOf = (error: unknown): Refusal => {
  const { message = "", ...rest } = errorOf(error);
  return new Refusal({ message: visible(message), ...rest });
};

const messageOf = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      // a number JSON has no more digits for is read as infinite: nobody can be answered under it
      id: Schema.Union([Schema.String, Schema.Finite]),
      method: Read.field(Schema.String),
      params: Read.field(Schema.Unknown),
      result: Read.field(Schema.Unknown),
      error: Read.field(Schema.Unknown),
    }),
  ),
);

/** The message a text holds, or `undefined` when it is no JSON-RPC. */
export const read = (text: string): Message | undefined => {
  const message = Option.getOrUndefined(messageOf(text));
  if (message === undefined) return undefined;
  const { id, method, params } = message;
  if (method !== undefined) return { _tag: "Request", id, method, params };
  const outcome = Read.outcomeOf(message, refusalOf);
  return outcome === undefined ? undefined : { _tag: "Answer", id, outcome };
};

/**
 * Where a message comes among those of its kind: its id, which grows. `undefined` for an id that is
 * no whole number, which has no place among the others.
 */
export const orderOf = (id: Id): number | undefined =>
  id === "" ? undefined : Read.count(Number(id));
