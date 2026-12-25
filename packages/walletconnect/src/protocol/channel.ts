/**
 * Questions and answers over the topics of a relay: what a side sends is sealed, what it reads is
 * opened, and an answer finds the question it is for.
 *
 * ```text
 * listen(topic, key, receive)     every request of the other side goes to `receive`, one at a time
 * ask(topic, key, method, …)      sealed and published. What it gives is the wait for the answer
 * expect(topic, id)               the same wait, for a question asked before this program started,
 *                                 whose id `listen` was given
 * catchUp(topic, id)              reads what the relay kept, and says whether that answer came
 * tell(topic, key, method, …)     the same as `ask`, for a message nobody answers
 * answer(topic, key, request, …)  the answer to a request, on the topic it came by
 * ```
 *
 * A question that went out counts as asked, whether the relay says that it has it or not: the other
 * side may have it, and its answer is what tells. Once its time is over, the relay is asked for
 * what it kept, for a program that was away finds the time over before it heard anything.
 *
 * A message is read once, though a relay may give it twice, and a side does not read its own. An
 * answer counts on the topic of its question only. What cannot be opened or read is dropped: it
 * was not sealed by the other side.
 */
import { Clock, Deferred, Effect, Exit, Result, type Scope } from "effect";
import type { RelayError } from "../relay/errors.ts";
import { pauses } from "../relay/pauses.ts";
import type { Outgoing, Relay } from "../relay/service.ts";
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
  /** An id for a question, for whoever has to know it before it is asked. */
  readonly nextId: Effect.Effect<number>;
  readonly listen: (
    room: Room,
    receive: (request: Messages.Request) => Effect.Effect<void>,
    options?: Listening,
  ) => Effect.Effect<void, RelayError, Scope.Scope>;
  /**
   * Done once the relay has the question, or the other side answered it. What it gives waits for
   * the answer: it fails with `late` when the question is over, and with `over` when the topic is
   * no longer listened to. A failure of `ask` itself is of a question nobody got.
   */
  readonly ask: (
    room: Room,
    method: string,
    params: object,
    options?: AskOptions,
  ) => Effect.Effect<Effect.Effect<unknown, Messages.Refusal>, RelayError | Messages.Refusal>;
  /** Waits for the answer to a question by its id, on a topic that is listened to. */
  readonly expect: (
    room: Room,
    id: number,
    /** When the question is over, in milliseconds since 1970, and how long it was good for. */
    until: number,
    ttl: number,
  ) => Effect.Effect<unknown, Messages.Refusal>;
  /**
   * Reads what the relay keeps for a topic that is listened to, and says whether the answer to a
   * question that is waited for was there, or came before.
   */
  readonly catchUp: (room: Room, id: number) => Effect.Effect<boolean, RelayError>;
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

export interface Listening {
  /** The id of a question that was asked before: its answer may be the first to come. */
  readonly expected?: number;
  /**
   * Run with the answer to `expected`, before the relay is told that it was read. The relay does
   * not give it again: what the next start needs of it is written here.
   */
  readonly noted?: (answer: unknown) => Effect.Effect<void>;
  /**
   * Called with the id of an answer to a question nobody asked here: another tab of this side did
   * it.
   */
  readonly answered?: (id: Messages.Id) => Effect.Effect<void>;
}

export interface AskOptions extends Partial<Pick<Messages.Posting, "ttl" | "prompt">> {
  /** The id of the question. Default: one drawn now. */
  readonly id?: number;
  /** When its answer is of no use any more, in milliseconds since 1970. Default: after its `ttl`. */
  readonly until?: number;
}

/** JSON-RPC's code for a question that cannot be understood. */
const INVALID_PARAMS = -32602;

/** How long a relay that was asked has to hand over what it kept. */
const HANDING = "5 seconds";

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
/** What a question ends with when its time is over, and the relay has no answer to it. */
export const late = new Messages.Refusal({ message: "The other side did not answer in time" });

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
      posting: Messages.Posting & Pick<Outgoing, "until">,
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

    /**
     * The wait for the answer to a question. It is there before the question is out. On a topic
     * nobody listens to, no answer can come.
     */
    const waiting = ({ topic }: Room, id: number) => {
      const asked = topics.get(topic)?.asked;
      if (asked === undefined) return undefined;
      const answer = asked.get(String(id)) ?? Deferred.makeUnsafe<unknown, Messages.Refusal>();
      asked.set(String(id), answer);
      const forget = Effect.sync(() => asked.delete(String(id)));
      return { answer: Deferred.await(answer), forget };
    };

    /**
     * An answer, until its question is over. The relay keeps the answer for as long as it kept the
     * question: that is how long it is asked for it, when it cannot be reached.
     */
    const inTime = (
      topic: string,
      answer: Effect.Effect<unknown, Messages.Refusal>,
      until: number,
      ttl: number,
    ) => {
      const ending = Effect.gen(function* () {
        yield* Effect.sleep(Math.max(0, until - (yield* Clock.currentTimeMillis)));
        yield* relay
          .refresh(topic)
          .pipe(Effect.retry(pauses), Effect.ignore, Effect.timeoutOption(ttl * 1000));
        yield* Effect.sleep(HANDING);
        return yield* late;
      });
      return Effect.raceFirst(answer, ending);
    };

    return {
      nextId,

      listen: (room, receive, options) =>
        Effect.gen(function* () {
          const expected = options?.expected;
          const heard: Heard = { marks: new Set(), asked: new Map() };
          if (expected !== undefined) heard.asked.set(String(expected), Deferred.makeUnsafe());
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
              const id = String(read.id);
              const answer = heard.asked.get(id);
              if (answer === undefined) return options?.answered?.(read.id) ?? Effect.void;
              const { outcome } = read;
              const given = Deferred.done(
                answer,
                Result.match(outcome, { onSuccess: Exit.succeed, onFailure: Exit.fail }),
              );
              return Result.isSuccess(outcome) && id === String(expected)
                ? Effect.andThen(options?.noted?.(outcome.success) ?? Effect.void, given)
                : Effect.asVoid(given);
            }),
          );
        }),

      ask: Effect.fnUntraced(function* (room, method, params, options = {}) {
        const { id = yield* nextId, until: end, ...posted } = options;
        const text = Messages.request(id, method, params);
        if (text === undefined) return yield* unwritable(method);
        const wait = waiting(room, id);
        if (wait === undefined) return yield* over;
        const { answer, forget } = wait;
        const posting = {
          ...Messages.asking(method),
          ...posted,
          ...(end === undefined ? {} : { until: end }),
        };
        const until = end ?? (yield* Clock.currentTimeMillis) + posting.ttl * 1000;
        yield* publish(room, text, posting).pipe(
          // It went out, and may have come: only the other side can say.
          Effect.catchIf(
            (error) => error._tag === "RelayError" && error.reason._tag === "Unconfirmed",
            () => Effect.void,
          ),
          // The answer may come before the relay says that it has the question, or in its place.
          Effect.raceFirst(Effect.exit(answer)),
          Effect.onError(() => forget),
        );
        yield* logged("sent", room.topic, method);
        return Effect.ensuring(inTime(room.topic, answer, until, posting.ttl), forget);
      }),

      expect: (room, id, until, ttl) =>
        Effect.suspend(() => {
          const wait = waiting(room, id);
          return wait === undefined
            ? Effect.fail(over)
            : Effect.ensuring(inTime(room.topic, wait.answer, until, ttl), wait.forget);
        }),

      catchUp: Effect.fnUntraced(function* ({ topic }, id) {
        // one that nobody waits for any more has its answer
        const answer = topics.get(topic)?.asked.get(String(id));
        yield* relay.refresh(topic);
        return answer === undefined || Deferred.isDoneUnsafe(answer);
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
        const refusal = Result.isFailure(outcome) ? outcome.failure : undefined;
        yield* publish(room, text, Messages.answering(request.method, refusal));
        yield* logged("answered", room.topic, request.method);
      }),
    };
  });
