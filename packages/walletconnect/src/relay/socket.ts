/**
 * A relay over one WebSocket: JSON-RPC, one object in each frame.
 *
 * ```text
 * a topic, or something to publish      the socket opens, with a token signed for this attempt
 *   irn_batchSubscribe(topics)          what waited for this client comes, then what is published
 *   irn_publish(…)                      sent again on the next connection when this one was lost
 * irn_subscription(message)             handed to the topic's reader, then answered `true`.
 *                                       One that was not answered comes again on the next connection
 * nothing to listen to nor to say       the socket closes
 *
 * the socket is lost                    opened again: at once when it had lasted 5 seconds, else
 *                                       after half a second, then longer, 5 seconds at most
 * closed with 3000                      the relay does not want this client: whoever waits is told
 *                                       why, and the next call tries again
 * nothing heard for 30 seconds          a question is asked. One with no answer in 10 seconds: the
 *                                       socket is dead, and a new one is opened
 * ```
 *
 * The relay is not told that a topic is left: that ends with the socket, and until then what comes
 * for it is answered and dropped.
 */
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import { Clock, Deferred, Duration, Effect, Exit, Latch, Queue, Result, type Scope } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import * as Socket from "effect/socket/Socket";
import * as Ids from "../protocol/ids.ts";
import * as Read from "../protocol/read.ts";
import { audienceOf, dialed, nameOf } from "./address.ts";
import { RelayError } from "./errors.ts";
import * as Identity from "./identity.ts";
import type { Options } from "./Relay.ts";
import type { Incoming, Relay } from "./service.ts";
import * as Token from "./token.ts";

/** The longest message the relay of Reown takes, in characters. */
const LONGEST = 399_000;
/** The most topics of one `irn_batchSubscribe`. */
const BATCH = 500;
/** The code a relay closes with when it does not want this client. */
const UNWANTED = 3000;

const TICK = 5000;
const SETTLED = 5000;
const SILENCE = 30_000;
const DEAD = 10_000;

/** A question that waits for its answer. */
interface Call {
  readonly text: string;
  readonly method: string;
  readonly answer: Deferred.Deferred<unknown, RelayError>;
  /** When it was last written to a socket. */
  at: number | undefined;
}

interface Delivery {
  readonly message: Incoming;
  readonly done: Effect.Effect<void>;
}

interface Topic {
  readonly inboxes: Set<Queue.Queue<Delivery>>;
  /** Done once the relay was asked for its messages. */
  heard: Deferred.Deferred<void, RelayError>;
}

/** The socket that is open. */
interface Link {
  readonly scope: Scope.Scope;
  readonly write: (text: string) => Effect.Effect<void>;
}

/** Why a connection ended. `unwanted`: another one would end the same way. */
interface Ending {
  readonly error: RelayError;
  readonly unwanted?: boolean;
}

export const make = (
  options: Options & { readonly keptAs: string },
): Effect.Effect<
  Relay["Service"],
  never,
  KeyValueStore | Socket.WebSocketConstructor | Scope.Scope
> =>
  Effect.gen(function* () {
    const makeSocket = yield* Socket.WebSocketConstructor;
    const identity = yield* Identity.make(options.keptAs);
    const nextId = yield* Ids.make;
    const subject = bytesToHex(randomBytes(32));
    const patience = Duration.fromInputUnsafe(options.patience ?? "30 seconds");
    const name = nameOf(options.url);

    const topics = new Map<string, Topic>();
    const calls = new Map<string, Call>();
    let link: Link | undefined;
    /** Why there is no connection, when the last attempt at one failed. */
    let trouble: RelayError | undefined;

    const busy = Latch.makeUnsafe(false);
    const idle = Latch.makeUnsafe(true);
    const called = Latch.makeUnsafe(false);
    /** Something is wanted of the relay. */
    const stir = () => {
      idle.closeUnsafe();
      busy.openUnsafe();
      called.openUnsafe();
    };
    /** Something no longer is. */
    const settle = () => {
      if (topics.size > 0 || calls.size > 0) return;
      busy.closeUnsafe();
      idle.openUnsafe();
    };

    const unreachable = (why: string) =>
      new RelayError({
        reason: "Unreachable",
        message: `The relay ${name} cannot be reached: ${why}. It is still being tried`,
      });

    const within = <A>(waiting: Effect.Effect<A, RelayError>) =>
      Effect.timeoutOrElse(waiting, {
        duration: patience,
        orElse: () =>
          Effect.fail(trouble ?? unreachable(`no answer within ${Duration.format(patience)}`)),
      });

    const send = (to: Link, call: Call) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) => {
        call.at = now;
        return to.write(call.text);
      });

    /** Asks the relay, on this connection or on the next one, for as long as someone waits. */
    const ask = (method: string, params: object): Effect.Effect<unknown, RelayError> =>
      Effect.gen(function* () {
        const id = yield* nextId;
        const call: Call = {
          text: JSON.stringify({ id, jsonrpc: "2.0", method, params }),
          method,
          answer: Deferred.makeUnsafe(),
          at: undefined,
        };
        return yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            calls.set(String(id), call);
            stir();
          }),
          () =>
            Effect.andThen(
              Effect.suspend(() => (link === undefined ? Effect.void : send(link, call))),
              Deferred.await(call.answer),
            ),
          () =>
            Effect.sync(() => {
              calls.delete(String(id));
              settle();
            }),
        );
      });

    /** Asks for the messages of topics, on the connection that is open. */
    const follow = (to: Link, names: ReadonlyArray<string>) =>
      Effect.exit(
        names.length === 1
          ? ask("irn_subscribe", { topic: names[0] })
          : ask("irn_batchSubscribe", { topics: names }),
      ).pipe(
        Effect.map((exit) => {
          for (const name of names) {
            const topic = topics.get(name);
            if (topic === undefined) continue;
            Deferred.doneUnsafe(topic.heard, Exit.asVoid(exit));
          }
        }),
        Effect.forkIn(to.scope),
      );

    // --- what the relay says ------------------------------------------------------------------

    const deliver = (to: Link, id: unknown, params: unknown) => {
      const { topic, message, tag, publishedAt } = Read.fields(Read.fields(params)["data"]);
      const acknowledge = to.write(JSON.stringify({ id, jsonrpc: "2.0", result: true }));
      const inboxes = topics.get(Read.text(topic))?.inboxes;
      // Not listened to any more: answered all the same, or it would come at each connection.
      if (inboxes === undefined) return acknowledge;
      let left = inboxes.size;
      const delivery: Delivery = {
        message: {
          topic: Read.text(topic),
          message: Read.text(message),
          tag: Read.count(tag) ?? 0,
          publishedAt: Read.count(publishedAt) ?? 0,
        },
        // To the connection it came by: on another one the relay has given it again.
        done: Effect.suspend(() => (--left === 0 && link === to ? acknowledge : Effect.void)),
      };
      return Effect.sync(() => {
        for (const inbox of inboxes) Queue.offerUnsafe(inbox, delivery);
      });
    };

    const refused = (method: string, error: unknown) => {
      const { message, data } = Read.fields(error);
      const said = [Read.text(message), Read.text(data)].filter((text) => text !== "").join(", ");
      return new RelayError({
        reason: "Refused",
        message: said.includes("NotParticipant")
          ? `The relay ${name} refused ${method}: this topic already has its two sides. A session goes on under the identity it was made with, which is kept in the same KeyValueStore. Connect again`
          : `The relay ${name} refused ${method}: ${said === "" ? "it gave no reason" : said}`,
      });
    };

    const answered = (id: unknown, frame: { readonly [key: string]: unknown }) => {
      // The error for a call the relay could not read has the id 0: with one call that waits,
      // that call is the one.
      const only = calls.size === 1 ? calls.values().next().value : undefined;
      const call = calls.get(String(id)) ?? ("error" in frame ? only : undefined);
      if (call === undefined) return Effect.void;
      return Deferred.done(
        call.answer,
        "error" in frame
          ? Exit.fail(refused(call.method, frame["error"]))
          : Exit.succeed(frame["result"]),
      );
    };

    const dispatch = (to: Link, text: string) => {
      const frame = Read.fields(Read.json(text));
      const { id, method, params } = frame;
      if (method === "irn_subscription") return deliver(to, id, params);
      // the close that follows says the same, with its code
      if (Read.fields(frame["error"])["code"] === UNWANTED) return Effect.void;
      return method === undefined ? answered(id, frame) : Effect.void;
    };

    // --- the connection -------------------------------------------------------------------------

    const dial = Effect.gen(function* () {
      const { seed } = yield* identity;
      const audience = audienceOf(options.url);
      if (audience === undefined) return yield* unreachable("this is not a URL");
      const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);
      const auth = Token.sign(seed, { audience, subject, now });
      return dialed(options.url, { auth, projectId: options.projectId });
    });

    const unwanted = (reason: string): Ending => ({
      unwanted: true,
      error: /jwt|token/i.test(reason)
        ? new RelayError({
            reason: "Refused",
            message: `The relay ${name} refused the token of this program: ${reason}. A token is good for a day: the clock of this machine may be wrong`,
          })
        : new RelayError({
            reason: "ProjectId",
            message: `The relay ${name} refused the project id: ${reason === "" ? "it gave no reason" : reason}. Check the id, and that its project allows this site`,
          }),
    });

    const ending = ({ reason }: Socket.SocketError): Ending => {
      if (reason._tag !== "SocketCloseError") {
        const timeout = reason._tag === "SocketOpenError" && reason.kind === "Timeout";
        return {
          error: unreachable(timeout ? "the socket did not open in time" : "the socket failed"),
        };
      }
      return reason.code === UNWANTED
        ? unwanted(reason.closeReason ?? "")
        : { error: unreachable(`the socket closed with code ${reason.code}`) };
    };

    /** Ends when the socket no longer answers. */
    const alive = (to: Link, heardAt: () => number) =>
      Effect.gen(function* () {
        let last = yield* Clock.currentTimeMillis;
        while (true) {
          yield* Effect.sleep(TICK);
          const now = yield* Clock.currentTimeMillis;
          const written = [...calls.values()].flatMap(({ at }) => (at === undefined ? [] : [at]));
          if (written.some((at) => now - at > DEAD)) {
            return yield* Effect.fail<Ending>({ error: unreachable("it stopped answering") });
          }
          // A tick that comes late is a machine that slept: its socket may be dead, and say nothing.
          const slept = now - last > 2 * TICK;
          const [topic] = topics.keys();
          if (
            written.length === 0 &&
            topic !== undefined &&
            (slept || now - heardAt() >= SILENCE)
          ) {
            yield* follow(to, [topic]);
          }
          last = now;
        }
      });

    /** One connection, from open to close. It succeeds when nothing is wanted of the relay any more. */
    const connection = Effect.gen(function* () {
      const url = yield* Effect.mapError(dial, (error): Ending => ({ error }));
      const socket = yield* Socket.makeWebSocket(url).pipe(
        Effect.provideService(Socket.WebSocketConstructor, makeSocket),
      );
      const writer = yield* socket.writer;
      const reader = yield* Effect.mapError(socket.reader, ending);
      let heard = yield* Clock.currentTimeMillis;
      const open: Link = {
        scope: yield* Effect.scope,
        // one that fails is of a socket that is closing: what was written goes on the next
        write: (text) => Effect.ignore(writer.write(text)),
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          link = open;
          trouble = undefined;
        }),
        () => Effect.sync(() => (link = undefined)),
      );
      yield* Effect.logDebug(`Connected to the relay ${name}`);
      const waiting = [...calls.values()];
      const names = [...topics.keys()];
      for (let start = 0; start < names.length; start += BATCH) {
        yield* follow(open, names.slice(start, start + BATCH));
      }
      for (const call of waiting) yield* send(open, call);

      const read = Effect.gen(function* () {
        while (true) {
          const frames = yield* Effect.mapError(reader.pull, ending);
          heard = yield* Clock.currentTimeMillis;
          for (const frame of frames) {
            yield* dispatch(
              open,
              typeof frame === "string" ? frame : new TextDecoder().decode(frame),
            );
          }
        }
      });
      const left = Effect.gen(function* () {
        do {
          yield* idle.await;
          // what follows at once, such as the message after an answer, goes by the same socket
          yield* Effect.sleep("1 second");
        } while (!idle.isOpen());
      });
      yield* Effect.raceAllFirst([read, alive(open, () => heard), left]);
    }).pipe(
      Effect.scoped,
      // The constructor of a socket throws on a URL it cannot use.
      Effect.catchDefect(() =>
        Effect.fail<Ending>({ error: unreachable("no socket can be opened at this URL") }),
      ),
    );

    /** Everyone who waits is told that waiting is of no use. */
    const giveUp = (error: RelayError) =>
      Effect.sync(() => {
        for (const { answer } of calls.values()) Deferred.doneUnsafe(answer, Exit.fail(error));
        for (const topic of topics.values()) {
          Deferred.doneUnsafe(topic.heard, Exit.fail(error));
          topic.heard = Deferred.makeUnsafe();
        }
      });

    yield* Effect.gen(function* () {
      let misses = 0;
      while (true) {
        yield* busy.await;
        const since = yield* Clock.currentTimeMillis;
        const ended = yield* Effect.result(connection);
        if (Result.isSuccess(ended)) {
          misses = 0;
          continue;
        }
        const { error, unwanted } = ended.failure;
        yield* Effect.logDebug(error.message);
        if (unwanted === true) {
          called.closeUnsafe();
          yield* giveUp(error);
          yield* Effect.raceFirst(called.await, Effect.sleep("5 minutes"));
          continue;
        }
        trouble = error;
        if ((yield* Clock.currentTimeMillis) - since >= SETTLED) misses = 0;
        else yield* Effect.sleep(Math.min(5000, 500 * 1.5 ** misses++));
      }
    }).pipe(Effect.forkScoped);

    // --- the service ----------------------------------------------------------------------------

    return {
      id: Effect.map(identity, ({ id }) => id),
      publish: ({ topic, message, tag, ttl, prompt = false }) =>
        message.length > LONGEST
          ? Effect.fail(
              new RelayError({
                reason: "Refused",
                message: `This message is too long for a relay: ${message.length} characters once sealed, and ${LONGEST} at most`,
              }),
            )
          : Effect.asVoid(within(ask("irn_publish", { topic, message, ttl, tag, prompt }))),
      subscribe: (topic, receive) =>
        Effect.gen(function* () {
          const inbox = yield* Queue.unbounded<Delivery>();
          const heard = yield* Effect.acquireRelease(
            Effect.gen(function* () {
              const known = topics.get(topic);
              const followed: Topic = known ?? {
                inboxes: new Set(),
                heard: Deferred.makeUnsafe(),
              };
              followed.inboxes.add(inbox);
              topics.set(topic, followed);
              stir();
              if (known === undefined && link !== undefined) yield* follow(link, [topic]);
              return followed;
            }),
            (followed) =>
              Effect.sync(() => {
                followed.inboxes.delete(inbox);
                if (followed.inboxes.size > 0) return;
                topics.delete(topic);
                settle();
              }),
          );
          yield* Queue.take(inbox).pipe(
            Effect.flatMap(({ message, done }) => Effect.andThen(receive(message), done)),
            Effect.forever,
            Effect.forkScoped,
          );
          yield* within(Effect.suspend(() => Deferred.await(heard.heard)));
        }),
    };
  });
