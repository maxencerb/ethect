/**
 * Questions and answers over the topics of a relay: what a side sends is sealed, what it reads is
 * opened, and an answer finds the question it is for.
 *
 * ```text
 * listen(topic, key, receive)     every request of the other side goes to `receive`, one at a time
 * ask(topic, key, method, …)      sealed and published. What it gives is the wait for the answer
 * tell(topic, key, method, …)     the same, for a message nobody answers
 * answer(topic, key, request, …)  the answer to a request, on the topic it came by
 * ```
 *
 * A message is read once, though a relay may give it twice, and a side does not read its own. An
 * answer counts on the topic of its question only. What cannot be opened or read is dropped: it
 * was not sealed by the other side.
 */
import { Deferred, Effect, Exit, Result, type Scope } from "effect";
import type { RelayError } from "../relay/errors.ts";
import type { Relay } from "../relay/service.ts";
import * as Envelope from "./envelope.ts";
import * as Ids from "./ids.ts";
import type { Key } from "./keys.ts";
import * as Messages from "./messages.ts";

/** Where a session or a pairing is spoken: a topic, and the key of what is said there. */
export interface Room {
  readonly topic: string;
  readonly key: Key;
}

export interface Channel {
  readonly listen: (
    room: Room,
    receive: (request: Messages.Request) => Effect.Effect<void>,
  ) => Effect.Effect<void, RelayError, Scope.Scope>;
  /** Done once the relay has the question. What it gives waits for the answer, for ever. */
  readonly ask: (
    room: Room,
    method: string,
    params: object,
    ttl?: number,
  ) => Effect.Effect<Effect.Effect<unknown, Messages.Refusal>, RelayError | Messages.Refusal>;
  readonly tell: (
    room: Room,
    method: string,
    params: object,
  ) => Effect.Effect<void, RelayError | Messages.Refusal>;
  readonly answer: (
    room: Room,
    request: Messages.Request,
    outcome: Result.Result<unknown, Messages.Refusal>,
  ) => Effect.Effect<void, RelayError | Messages.Refusal>;
}

/** JSON-RPC's code for a question that cannot be understood. */
const INVALID_PARAMS = -32602;

/** How many messages of a topic are remembered as read. */
const REMEMBERED = 500;

/** What is known of a topic this side listens to. */
interface Heard {
  /** The marks of the messages that were read, or sent, the latest last. */
  readonly marks: Set<string>;
  /** The questions that wait for an answer. */
  readonly asked: Map<string, Deferred.Deferred<unknown, Messages.Refusal>>;
}

/** What a question ends with when nobody listens for its answer any more. */
export const over = new Messages.Refusal({ code: 6000, message: "The session is over" });

export const make = (relay: Relay["Service"]): Effect.Effect<Channel> =>
  Effect.gen(function* () {
    const nextId = yield* Ids.make;
    const topics = new Map<string, Heard>();

    /** Remembers a message, and says whether it is a new one. */
    const isNew = ({ marks }: Heard, message: string): boolean => {
      const mark = Envelope.markOf(message);
      if (marks.has(mark)) return false;
      marks.add(mark);
      if (marks.size > REMEMBERED) marks.delete(marks.values().next().value!);
      return true;
    };

    const logged = (what: string, topic: string, method: string) =>
      Effect.annotateLogs(Effect.logDebug(`WalletConnect ${what} ${method}`), { topic });

    const publish = Effect.fnUntraced(function* (
      { topic, key }: Room,
      text: string,
      posting: Messages.Posting,
    ) {
      const message = yield* Envelope.seal(key, text);
      // before it is published: the relay may give it back at once
      const heard = topics.get(topic);
      if (heard !== undefined) isNew(heard, message);
      yield* relay.publish({ topic, message, ...posting });
    });

    const unwritable = (method: string) =>
      new Messages.Refusal({
        code: INVALID_PARAMS,
        message: `${method} cannot be sent: it holds what JSON cannot write, such as a bigint. Write it as text`,
      });

    return {
      listen: (room, receive) =>
        Effect.gen(function* () {
          const heard: Heard = { marks: new Set(), asked: new Map() };
          yield* Effect.acquireRelease(
            Effect.sync(() => topics.set(room.topic, heard)),
            () =>
              Effect.sync(() => {
                if (topics.get(room.topic) === heard) topics.delete(room.topic);
                for (const answer of heard.asked.values()) {
                  Deferred.doneUnsafe(answer, Exit.fail(over));
                }
              }),
          );
          yield* relay.subscribe(room.topic, ({ message }) =>
            Effect.suspend(() => {
              if (!isNew(heard, message)) return Effect.void;
              const text = Envelope.open(room.key, message);
              const read = text === undefined ? undefined : Messages.read(text);
              if (read === undefined) return logged("dropped", room.topic, "what it cannot read");
              if (read._tag === "Request") {
                return Effect.andThen(logged("received", room.topic, read.method), receive(read));
              }
              const answer = heard.asked.get(String(read.id));
              return answer === undefined
                ? Effect.void
                : Effect.asVoid(
                    Deferred.done(
                      answer,
                      Result.match(read.outcome, { onSuccess: Exit.succeed, onFailure: Exit.fail }),
                    ),
                  );
            }),
          );
        }),

      ask: Effect.fnUntraced(function* (room, method, params, ttl) {
        const id = yield* nextId;
        const text = Messages.request(id, method, params);
        if (text === undefined) return yield* unwritable(method);
        const answer = Deferred.makeUnsafe<unknown, Messages.Refusal>();
        const asked = topics.get(room.topic)?.asked;
        // before it is published: the answer may come before the relay says it has the question
        asked?.set(String(id), answer);
        const forget = Effect.sync(() => asked?.delete(String(id)));
        const posting = Messages.asking(method);
        yield* publish(room, text, { ...posting, ttl: ttl ?? posting.ttl }).pipe(
          Effect.onError(() => forget),
        );
        yield* logged("sent", room.topic, method);
        return Effect.ensuring(Deferred.await(answer), forget);
      }),

      tell: Effect.fnUntraced(function* (room, method, params) {
        const text = Messages.request(yield* nextId, method, params);
        if (text === undefined) return yield* unwritable(method);
        yield* publish(room, text, Messages.asking(method));
        yield* logged("sent", room.topic, method);
      }),

      answer: Effect.fnUntraced(function* (room, request, outcome) {
        const text = Messages.answer(request.id, outcome);
        if (text === undefined) return yield* unwritable(`The answer to ${request.method}`);
        yield* publish(room, text, Messages.answering(request.method));
        yield* logged("answered", room.topic, request.method);
      }),
    };
  });
