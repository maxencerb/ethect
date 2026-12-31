/**
 * The calls made close to each other as one JSON-RPC batch: what `batch` of `Transport.http` asks for.
 */
import { Context, Duration, Effect, Exit, Option } from "effect";
import type { Sent } from "../internal/client.ts";
import { nowIn } from "../internal/now.ts";
import type { Answer } from "./http.ts";
import * as JsonRpc from "./jsonRpc.ts";
import type { Error, Transport } from "./service.ts";
import { oneAnswer } from "./together.ts";
import type { HttpOptions } from "./Transport.ts";
import { Tries } from "./tries.ts";

/** A call of a batch, and how the fiber that waits for it goes on. */
interface Call {
  readonly method: string;
  readonly params: JsonRpc.Params;
  readonly tries: Array<Sent> | undefined;
  readonly resume: (outcome: JsonRpc.Outcome) => void;
}

/** Calls that share a request, from the first of them until each has its outcome. */
interface Batch {
  /** Those that somebody waits for. */
  readonly calls: Set<Call>;
  /** When its window is over, in milliseconds. */
  readonly end: number;
  /** Interrupts what it is at: its window, then the request. */
  stop?: () => void;
}

/** What a batch is sent with: the HTTP transport it is of. */
export interface Wire {
  /** The id of the next call, a batch or not. */
  readonly nextId: () => number;
  readonly write: (message: JsonRpc.Request) => Effect.Effect<string, Error>;
  /** Sends a body, and tells `sent` of each time it left. */
  readonly exchange: (body: string, sent: Sent) => Effect.Effect<Answer, Error>;
  /** What a method fails with, once its request was `sent` as many times. */
  readonly failing: (method: string, sent: Sent, failure: Error) => Error;
  /** Takes what is secret out of a failure, for a request that was `sent`. */
  readonly sealed: (sent: Sent) => (error: Error) => Error;
}

/** A way to send calls together. */
export type Batching = (
  options: NonNullable<HttpOptions["batch"]>,
  wire: Wire,
) => Transport["Service"]["request"];

/** Sends the calls of a window as one request, and gives each its own outcome. */
export const batched: Batching = (
  { window, maxSize = 1000 },
  { exchange, failing, nextId, sealed, write },
) => {
  // The outcome of each call of a batch, by its id as text.
  const outcomes = ({ read, json, unanswered }: Answer, sent: Sent) => {
    const seal = sealed(sent);
    if (!Array.isArray(json)) {
      // An error in place of the batch is the answer to every call in it.
      const message = read(json);
      const refusal: JsonRpc.Outcome =
        message._tag === "Answer" && Exit.isFailure(message.outcome)
          ? Exit.mapError(message.outcome, seal)
          : Exit.fail(unanswered());
      return () => refusal;
    }
    // Answers come back in any order, and a node may leave some out. One
    // that is not JSON-RPC only fails the call it names.
    const byId = new Map<string, readonly [JsonRpc.Message, element: unknown]>();
    for (const element of json) {
      const message = read(element);
      if (message._tag === "Notification") continue;
      const key = JsonRpc.keyOf(message.id);
      const known = byId.get(key)?.[0];
      // Of two answers to a call, the one that says it was done: a payment that a node took, and
      // refuses the second time, is on its way.
      const done = known?._tag === "Answer" && Exit.isSuccess(known.outcome);
      if (!done) byId.set(key, [message, element]);
    }
    // a failure is made for a call of the batch alone: an answer can hold a million elements
    return (id: string): JsonRpc.Outcome => {
      const [message, element] = byId.get(id) ?? [];
      if (message?._tag === "Answer") return Exit.mapError(message.outcome, seal);
      return Exit.fail(message === undefined ? unanswered() : seal(JsonRpc.malformed(element)));
    };
  };

  const wait = window === undefined ? Effect.yieldNow : Effect.sleep(window);
  const lasts = window === undefined ? 0 : Duration.toMillis(window);
  /** The batch that calls join. It takes no more once it leaves. */
  let open: Batch | undefined;

  const leave = Effect.fnUntraced(function* (batch: Batch) {
    if (open === batch) open = undefined;
    const { calls } = batch;
    // A call that cannot be written fails alone: the batch goes without it.
    const written: Array<readonly [id: string, call: Call]> = [];
    const texts: Array<string> = [];
    for (const call of Array.from(calls)) {
      const id = nextId();
      const text = yield* Effect.exit(write(JsonRpc.request(id, call.method, call.params)));
      if (Exit.isSuccess(text)) {
        written.push([String(id), call]);
        texts.push(text.value);
      } else {
        calls.delete(call);
        call.resume(text);
      }
    }
    if (texts.length === 0) return;
    const sent: Sent = { times: 0 };
    for (const [, { tries }] of written) tries?.push(sent);
    const answer = yield* Effect.exit(
      Effect.map(exchange(`[${texts.join(",")}]`, sent), (answer) => outcomes(answer, sent)),
    );
    const ended = written.map(([id, { method, resume }]) => ({
      resume,
      outcome: Exit.mapError(Exit.isFailure(answer) ? answer : answer.value(id), (failure) =>
        failing(method, sent, failure),
      ),
    }));
    // Said before a call goes on: it may be asked again at once.
    oneAnswer(ended.flatMap(({ outcome }) => Option.toArray(Exit.findErrorOption(outcome))));
    for (const { outcome, resume } of ended) resume(outcome);
  });

  /** A batch is asked in the context of its first call, and in no fiber of a call. */
  const join = (context: Context.Context<never>, call: Call): Batch => {
    const run = Effect.runCallbackWith(context);
    const now = window === undefined ? 0 : nowIn(context);
    if (open !== undefined && now > open.end) {
      // The request that opened it was cut, as on Cloudflare Workers, and its timer with it.
      const late = open;
      late.stop?.();
      open = undefined;
      late.stop = run(leave(late));
    }
    const batch: Batch = open ?? { calls: new Set(), end: now + lasts };
    batch.calls.add(call);
    if (batch.calls.size >= maxSize) {
      batch.stop?.();
      open = undefined;
      batch.stop = run(leave(batch));
    } else if (open === undefined) {
      open = batch;
      batch.stop = run(
        Effect.andThen(
          wait,
          Effect.suspend(() => leave(batch)),
        ),
      );
    }
    return batch;
  };

  return (method, params) =>
    Effect.contextWith((context: Context.Context<never>) =>
      Effect.callback<unknown, Error>((resume) => {
        const call: Call = { method, params, tries: Context.get(context, Tries), resume };
        const batch = join(context, call);
        return Effect.sync(() => {
          batch.calls.delete(call);
          if (batch.calls.size > 0) return;
          // Nobody waits for any of them: it does not leave, or its request is aborted.
          if (open === batch) open = undefined;
          batch.stop?.();
        });
      }),
    );
};
