/**
 * A relay over one WebSocket: JSON-RPC, one object in each frame.
 *
 * ```text
 * a topic, or something to publish      the socket opens, with a token signed for this attempt
 *   irn_batchSubscribe(topics)          what waited for this client comes, then what is published
 *   irn_publish(…)                      sent again on each connection until the relay has it, or
 *                                       until the message is no longer good
 * irn_subscription(message)             handed to the topic's reader, then answered `true`.
 *                                       One that was not answered comes again on the next connection
 * more of a topic comes than is read    what comes next is left with the relay, unanswered, and
 *                                       asked for again once the topic's reader is done with the rest
 * nothing to listen to nor to say       the socket closes
 *
 * the socket is lost                    opened again: at once when it had lasted 5 seconds, else
 *                                       after half a second, then longer, 5 seconds at most
 * closed with 3000 before it served     the relay does not want this client: whoever waits is told
 *                                       why. The next call tries again, and so does a machine that
 *                                       was away. Closed so later, its token ran out: another one is
 *                                       signed, as for any socket that is lost
 * a topic is refused                    asked for again, for as long as the connection lasts
 * nothing heard for 30 seconds          a question is asked. One with no answer in 10 seconds: the
 *                                       socket is dead, and a new one is opened
 * the machine slept, the network is     a new socket at once: the one there is may be dead, and
 * back                                  say nothing
 * the browser stops the page            the socket closes first, or the relay would go on giving
 *                                       messages to a page that reads none
 * ```
 *
 * A call fails for certain only when it never went out: the socket that takes a message and the
 * relay that says so are two things, and a payment may be between them.
 *
 * What comes for a topic that nobody listens to any more is not answered: the relay keeps it, for
 * who listens to it later.
 */
import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import {
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Latch,
  Option,
  Queue,
  Result,
  Schema,
  type Scope,
} from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import { WebSocketConstructor, type WebSocketLike } from "effect/socket/Socket";
import * as Ids from "../protocol/ids.ts";
import { lasting } from "../protocol/lasting.ts";
import { visible } from "../protocol/visible.ts";
import * as Read from "../protocol/read.ts";
import { audienceOf, dialed, nameOf, type Url, withoutSecrets } from "./address.ts";
import { BATCH, endOf, FRAME, LONGEST, UNWANTED } from "./bounds.ts";
import { RelayError } from "./errors.ts";
import * as Identity from "./identity.ts";
import { pauses } from "./pauses.ts";
import * as Inboxes from "./inbox.ts";
import * as Platform from "./platform.ts";
import type { Options } from "./Relay.ts";
import type { Incoming, Relay } from "./service.ts";
import * as States from "./states.ts";
import * as Token from "./token.ts";
import * as Waking from "./waking.ts";

const TICK = 5000;
const SETTLED = 5000;
const SILENCE = 30_000;
const DEAD = 10_000;
/**
 * How much of a topic may wait to be read, in characters. Each message counts for some more than its
 * length: many short ones take room too. The longest that is read has room when nothing waits.
 */
const UNREAD = 2_000_000;
const EACH = 1000;

/** A number that is left out when a relay writes it in another way: the message counts for more. */
const Count = Schema.optionalKey(Schema.Int.pipe(Schema.catchDecoding(() => Effect.succeedNone)));
/** What a relay gives with `irn_subscription`. */
const givenIn = Schema.decodeUnknownOption(
  Schema.Struct({
    data: Schema.Struct({
      topic: Schema.String,
      message: Schema.String,
      tag: Count,
      publishedAt: Count,
    }),
  }),
);

/** A question that waits for its answer. */
interface Call {
  readonly id: string;
  readonly text: string;
  readonly method: string;
  readonly answer: Deferred.Deferred<unknown, RelayError>;
  /** When it was last written to a socket. */
  at: number | undefined;
  /** The connection it was first written to. Without one, it never went out. */
  first: Link | undefined;
  /** When what it says is no longer good, in milliseconds since 1970: it is not written after that. */
  readonly until: number;
}

/** A message, for everyone who listens to its topic. */
interface Delivery {
  readonly message: Incoming;
  readonly topic: Topic;
  readonly acknowledge: Effect.Effect<void>;
  /** How many of them are not done with it. */
  left: number;
  /** Done once none of them has it to read any more. */
  readonly read: Deferred.Deferred<void>;
}

/** What one of those who listen to a topic has to read. */
interface Inbox {
  readonly queue: Inboxes.Inbox<Delivery>;
  readonly unread: Set<Delivery>;
}

interface Topic {
  readonly inboxes: Set<Inbox>;
  /** Done once the relay was asked for its messages. */
  heard: Deferred.Deferred<void, RelayError>;
  /**
   * Open while there is a connection on which the relay said that it follows the topic, and nothing
   * was left with it since.
   */
  readonly given: Latch.Latch;
  /** How much of it waits to be read. */
  size: number;
  /** Whether something was left with the relay, and is to be asked for again. */
  isBehind: boolean;
}

/** The socket that is open. */
interface Link {
  readonly scope: Scope.Scope;
  readonly write: (text: string) => Effect.Effect<void>;
  /** The ids of the calls written to it that it did not answer, those given up since included. */
  readonly unanswered: Set<string>;
  /** The relay said something on it, other than that it does not want this client. */
  served: boolean;
}

/** Why a connection ended. */
interface Ending {
  readonly error: RelayError;
  /** Another one would end the same way. */
  readonly unwanted?: boolean;
  /** Another one is to be opened at once. */
  readonly renewed?: boolean;
}

export const make = (
  options: Options & {
    readonly url: Url;
    readonly keptAs: string;
  },
): Effect.Effect<Relay["Service"], never, KeyValueStore | WebSocketConstructor | Scope.Scope> =>
  Effect.gen(function* () {
    const makeSocket = yield* WebSocketConstructor;
    const identity = yield* Identity.make(options.keptAs);
    const nextId = yield* Ids.make;
    const clock = yield* Clock.clockWith(Effect.succeed);
    const subject = bytesToHex(randomBytes(32));
    const name = nameOf(options.url);
    const hide = withoutSecrets(options.url, options.projectId);
    const states = yield* States.make;
    const id = Effect.map(identity, ({ id }) => id);
    const lasts = lasting("requestTimeout", options.requestTimeout ?? "30 seconds", "30 seconds");
    if (Result.isFailure(lasts)) {
      const invalid = Effect.fail(
        new RelayError({
          reason: { _tag: "InvalidOption" },
          message: `${lasts.failure}: the relay ${name} is not used, and nothing was sent`,
        }),
      );
      return {
        id,
        changes: states.stream,
        publish: () => invalid,
        refresh: () => invalid,
        subscribe: () => invalid,
      };
    }
    const timeout = lasts.success;

    const topics = new Map<string, Topic>();
    const calls = new Map<string, Call>();
    let closed = false;
    let link: Link | undefined;
    /** The socket itself, the last one that was made. */
    let platform: WebSocketLike | undefined;
    /** The one that was opened last, once it is lost too. */
    let latest: Link | undefined;
    const hasServed = () => latest?.served === true;
    /** When the connection last looked at itself. Late, this program was away. */
    let looked: number | undefined;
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
        reason: { _tag: "Unreachable" },
        message: `The relay ${name} cannot be reached: ${why}`,
      });
    const unconfirmed = (why: string) =>
      new RelayError({
        reason: { _tag: "Unconfirmed" },
        message: `The relay ${name} did not say that it has this message: ${why}. It went out, and the other side may have it`,
      });
    const over = new RelayError({
      reason: { _tag: "Closed" },
      message: `The relay ${name} is closed: use it inside the program its layer is given to, or keep the layer open with a ManagedRuntime`,
    });

    const late = () => {
      const error =
        trouble ?? unreachable(`no answer within ${Duration.format(Duration.millis(timeout))}`);
      return error.reason._tag === "Unreachable"
        ? new RelayError({ reason: error.reason, message: `${error.message}. Nothing was sent` })
        : error;
    };
    const within = <A>(waiting: Effect.Effect<A, RelayError>) =>
      Effect.timeoutOrElse(waiting, {
        duration: timeout,
        orElse: () => Effect.suspend(() => Effect.fail(late())),
      });

    /** Why a message whose time is over was not taken. */
    const tooLate = ({ first }: Call) =>
      first === undefined ? late() : unconfirmed("it had until the message was no longer good");

    /**
     * Writes a call to a socket, unless it was given up by now. A machine that slept has its timers
     * late: a request to pay is not sent an hour after it was made.
     */
    const send = (to: Link, call: Call) =>
      Effect.flatMap(Clock.currentTimeMillis, (now) => {
        if (calls.get(call.id) !== call) return Effect.void;
        if (now >= call.until) return Deferred.fail(call.answer, tooLate(call));
        call.at = now;
        call.first ??= to;
        to.unanswered.add(call.id);
        return to.write(call.text);
      });

    /**
     * Asks the relay, on this connection and on the next ones, for as long as someone waits.
     * With an `until`, in milliseconds since 1970, it is a message, which waits no longer than it is
     * good.
     */
    const ask = (
      method: string,
      params: object,
      until = Infinity,
    ): Effect.Effect<unknown, RelayError> =>
      Effect.gen(function* () {
        if (closed) return yield* over;
        const id = yield* nextId;
        const call: Call = {
          id: String(id),
          text: JSON.stringify({ id, jsonrpc: "2.0", method, params }),
          method,
          answer: Deferred.makeUnsafe(),
          at: undefined,
          first: undefined,
          until,
        };
        return yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            calls.set(call.id, call);
            stir();
          }),
          () =>
            Effect.andThen(
              Effect.suspend(() => (link === undefined ? Effect.void : send(link, call))),
              Effect.raceFirst(
                Deferred.await(call.answer),
                until === Infinity ? Effect.never : ends(call),
              ),
            ),
          () =>
            Effect.sync(() => {
              calls.delete(call.id);
              settle();
            }),
        );
      });

    /** The end of a message nobody has yet, or that the relay does not say it has. */
    const ends = (call: Call) =>
      Effect.gen(function* () {
        const left = Effect.map(Clock.currentTimeMillis, (now) => Math.max(0, call.until - now));
        yield* Effect.sleep(Math.min(timeout, yield* left));
        if (call.first === undefined) {
          // given up as it is said: from here on nothing writes it
          calls.delete(call.id);
          return yield* tooLate(call);
        }
        yield* Effect.sleep(yield* left);
        return yield* tooLate(call);
      });

    /**
     * Tells whoever waits to be listened to. After a failure, the next ones wait for another try.
     */
    const heard = (names: ReadonlyArray<string>, exit: Exit.Exit<void, RelayError>) => {
      for (const name of names) {
        const topic = topics.get(name);
        if (topic !== undefined && Deferred.doneUnsafe(topic.heard, exit) && Exit.isFailure(exit)) {
          topic.heard = Deferred.makeUnsafe();
        }
      }
    };

    /**
     * Asks for the messages of topics on the connection that is open. Refused, it asks again: a
     * topic that is not followed is deaf, and nothing else would say so.
     */
    const follow = (to: Link, names: ReadonlyArray<string>) =>
      Effect.suspend(() => {
        const wanted = names.filter((name) => topics.has(name));
        if (wanted.length === 0) return Effect.void;
        const asked =
          wanted.length === 1
            ? ask("irn_subscribe", { topic: wanted[0] })
            : ask("irn_batchSubscribe", { topics: wanted });
        return asked.pipe(
          Effect.tapError((error) => Effect.logDebug(error.message)),
          Effect.match({
            onFailure: (error) => (heard(wanted, Exit.fail(error)), error),
            onSuccess: () => {
              for (const name of wanted) {
                const topic = topics.get(name);
                if (topic === undefined) continue;
                topic.isBehind = false;
                topic.given.openUnsafe();
              }
              heard(wanted, Exit.void);
            },
          }),
          Effect.flatMap((error) => (error === undefined ? Effect.void : Effect.fail(error))),
        );
      }).pipe(Effect.retry(pauses), Effect.ignore, Effect.forkIn(to.scope));

    /**
     * Tells the relay that a topic is left, when others go on: what comes for it is kept, and does
     * not count for what this socket did not read.
     */
    const leave = (from: Link, topic: string) =>
      ask("irn_unsubscribe", { topic, id: topic }).pipe(
        Effect.ignore,
        // written before who listens to it again asks for it
        Effect.forkIn(from.scope, { startImmediately: true }),
      );

    // --- what the relay says ------------------------------------------------------------------

    const sizeOf = ({ message }: Incoming) => message.length + EACH;

    const deliver = (to: Link, id: unknown, params: unknown) => {
      const acknowledge = to.write(JSON.stringify({ id, jsonrpc: "2.0", result: true }));
      const given = Option.getOrUndefined(givenIn(params));
      // nobody can read it: answered, it does not come again
      if (given === undefined) return acknowledge;
      const { message: text, publishedAt = 0, tag = 0, topic: name } = given.data;
      const topic = topics.get(name);
      // Not listened to any more, and not answered either: it is still there for who comes back.
      if (topic === undefined) return Effect.void;
      const message: Incoming = { topic: name, message: text, tag, publishedAt };
      // Nor is what there is no room for, and what follows it: they come again, in their order.
      if (topic.isBehind || topic.size + sizeOf(message) > UNREAD) {
        topic.isBehind = true;
        topic.given.closeUnsafe();
        return Effect.void;
      }
      const { inboxes } = topic;
      topic.size += sizeOf(message);
      const delivery: Delivery = {
        message,
        topic,
        // To the connection it came by: on another one the relay has given it again.
        acknowledge: Effect.suspend(() => (link === to ? acknowledge : Effect.void)),
        left: inboxes.size,
        read: Deferred.makeUnsafe(),
      };
      return Effect.sync(() => {
        for (const { queue, unread } of inboxes) {
          unread.add(delivery);
          Queue.offerUnsafe(queue, delivery);
        }
      });
    };

    /** One of those who listen is done with a message, or listens no more. */
    const done = ({ unread }: Inbox, delivery: Delivery) =>
      Effect.suspend(() => {
        if (!unread.delete(delivery) || --delivery.left > 0) return Effect.void;
        Deferred.doneUnsafe(delivery.read, Exit.void);
        const { acknowledge, message, topic } = delivery;
        topic.size -= sizeOf(message);
        // on another connection, the relay was asked for it already
        return topic.isBehind && topic.size === 0 && link !== undefined
          ? Effect.andThen(acknowledge, follow(link, [message.topic]))
          : acknowledge;
      });

    /**
     * Asks for the messages of a topic once more, and waits for those that came to be read. The
     * relay gives what it kept after it says that it follows a topic: the question that counts is
     * one asked after that, on the same connection.
     */
    const refresh = (name: string) =>
      Effect.gen(function* () {
        const topic = topics.get(name);
        while (true) {
          const at = topic?.given.isOpen() === true ? link : undefined;
          yield* ask("irn_subscribe", { topic: name });
          if (topic === undefined || topics.get(name) !== topic) return;
          if (at !== undefined && at === link && !topic.isBehind) break;
          yield* topic.given.await;
        }
        for (const { unread } of topic.inboxes) {
          // those there are now: more may come meanwhile
          const deliveries = [...unread];
          for (const { read } of deliveries) yield* Deferred.await(read);
        }
      });

    const refused = (to: Link, { first, method }: Call, error: unknown) => {
      const { message, data } = Read.fields(error);
      const said = hide(
        [Read.text(message), Read.text(data)].filter((text) => text !== "").join(", "),
      );
      // refused each time it comes: it was never taken
      if (/PayloadSize/.test(said)) {
        return new RelayError({
          reason: { _tag: "TooLong" },
          message: `This message is too long for the relay ${name}, which says ${visible(said)}`,
        });
      }
      // The relay may have taken it on the connection that was lost, and refuse what comes twice.
      if (method === "irn_publish" && first !== to)
        return unconfirmed(`it was sent twice, and refused the second time, ${visible(said)}`);
      return new RelayError({
        reason: { _tag: "Refused" },
        message: said.includes("NotParticipant")
          ? `The relay ${name} refused ${method}: this topic already has its two sides. A session goes on under the identity it was made with, which is kept in the same KeyValueStore. Connect again`
          : `The relay ${name} refused ${method}: ${said === "" ? "it gave no reason" : visible(said)}`,
      });
    };

    const answered = (to: Link, id: unknown, frame: { readonly [key: string]: unknown }) => {
      const read = Read.outcomeOf(frame, (error) => ({ error }));
      if (read === undefined) return Effect.void;
      // The error for a call the relay could not read has the id 0. It is of the one call that has no
      // answer on this socket, when there is one alone: a payment is not told what another call was.
      const [first, ...others] = to.unanswered;
      const isLost = String(id) === "0" && others.length === 0;
      const of = isLost && first !== undefined ? first : String(id);
      to.unanswered.delete(of);
      const call = calls.get(of);
      if (call === undefined) return Effect.void;
      const outcome =
        call.method === "irn_publish" && Result.isSuccess(read) && read.success === false
          ? Result.fail({ error: { message: "it answered false" } })
          : read;
      return Deferred.done(
        call.answer,
        Result.match(outcome, {
          onFailure: ({ error }) => Exit.fail(refused(to, call, error)),
          onSuccess: Exit.succeed,
        }),
      );
    };

    const dispatch = (to: Link, text: string) => {
      const frame = Read.fields(Read.json(text));
      const { id, method, params } = frame;
      // the close that follows says the same, with its code
      if (Read.fields(frame["error"])["code"] === UNWANTED) return Effect.void;
      to.served = true;
      states.set({ _tag: "Connected" });
      if (method === "irn_subscription") return deliver(to, id, params);
      return method === undefined ? answered(to, id, frame) : Effect.void;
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
            reason: { _tag: "Refused" },
            message: `The relay ${name} refused the token of this program: ${reason}. A token is good for a day: the clock of this machine may be wrong`,
          })
        : new RelayError({
            reason: { _tag: "ProjectId" },
            message: `The relay ${name} refused the project id: ${reason === "" ? "it gave no reason" : reason}. Check the id, and that its project allows this site`,
          }),
    });

    const ending = ({ code, reason = "", why }: Platform.End): Ending =>
      code === UNWANTED ? unwanted(hide(reason)) : { error: unreachable(why) };

    /**
     * Whether the clock was set back: how long ago something was is not known any more, and a socket
     * that says nothing would pass for a good one until the clock is where it was.
     */
    const isBack = (now: number) => looked !== undefined && now < looked;
    /** Whether this program was away: what it does every 5 seconds is late. */
    const wasAway = (now: number) =>
      isBack(now) || (looked !== undefined && now - looked > 2 * TICK);

    const renewed = (why: string): Ending => ({ error: unreachable(why), renewed: true });

    /** Ends when the socket no longer answers, or may not since the machine slept. */
    const alive = (to: Link, heardAt: () => number) =>
      Effect.gen(function* () {
        looked = yield* Clock.currentTimeMillis;
        while (true) {
          yield* Effect.sleep(TICK);
          const now = yield* Clock.currentTimeMillis;
          const away = wasAway(now);
          if (isBack(now)) return yield* Effect.fail(renewed("the clock was set back"));
          looked = now;
          // The timers of a page that is behind are late too, with nothing wrong: there it asks.
          if (away && Waking.isInFront()) {
            return yield* Effect.fail(renewed("the machine slept"));
          }
          const written = [...calls.values()].flatMap(({ at }) => (at === undefined ? [] : [at]));
          if (written.some((at) => now - at > DEAD)) {
            return yield* Effect.fail<Ending>({ error: unreachable("it stopped answering") });
          }
          const [topic] = topics.keys();
          if (written.length === 0 && topic !== undefined && (away || now - heardAt() >= SILENCE)) {
            yield* Effect.forkIn(Effect.ignore(ask("irn_subscribe", { topic })), to.scope);
          }
        }
      });

    /**
     * One connection, from open to close. It succeeds when nothing is wanted of the relay any more.
     */
    const connection = Effect.gen(function* () {
      const url = yield* Effect.mapError(dial, (error): Ending => ({ error }));
      const socket = yield* Effect.mapError(
        Platform.open(() => (platform = makeSocket(url))),
        ending,
      );
      let heard = yield* Clock.currentTimeMillis;
      const open: Link = {
        scope: yield* Effect.scope,
        // one that fails is of a socket that is closing: what was written goes on the next
        write: socket.write,
        unanswered: new Set(),
        served: false,
      };
      yield* Effect.logDebug(`Connected to the relay ${name}`);
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          link = open;
          latest = open;
          trouble = undefined;
        }),
        () =>
          Effect.sync(() => {
            link = looked = undefined;
            for (const { given } of topics.values()) given.closeUnsafe();
          }),
      );
      const waiting = [...calls.values()];
      const names = [...topics.keys()];
      for (let start = 0; start < names.length; start += BATCH) {
        yield* follow(open, names.slice(start, start + BATCH));
      }
      for (const call of waiting) yield* send(open, call);

      const read = Effect.gen(function* () {
        while (true) {
          const frames = yield* Effect.mapError(socket.pull, ending);
          heard = yield* Clock.currentTimeMillis;
          for (const frame of frames) {
            // No relay gives one so long. It is not answered, like any that is not read.
            if (frame.length > FRAME) {
              yield* Effect.logWarning(
                `Left out a frame of the relay ${name}: it has ${frame.length} characters, and ${FRAME} are read at most`,
              );
              continue;
            }
            // One it cannot read ends nothing: with this loop, no message would ever come again.
            yield* Effect.catchDefect(
              Effect.suspend(() => dispatch(open, frame)),
              () => Effect.logDebug(`Ignored what is no frame of a relay, from ${name}`),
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
    }).pipe(Effect.scoped);

    /**
     * The relay does not want this client, and whoever waits is told: waiting is of no use. A call
     * that went out on another connection goes on, for the relay may have it.
     */
    const giveUp = (error: RelayError) =>
      Effect.sync(() => {
        for (const { answer, first } of calls.values()) {
          if (first === undefined || first === latest) {
            Deferred.doneUnsafe(answer, Exit.fail(error));
          }
        }
        heard([...topics.keys()], Exit.fail(error));
      });

    /**
     * Open when another connection is to take the place of the one there is, or of the wait for it.
     */
    const anew = Latch.makeUnsafe(false);
    const awake = Latch.makeUnsafe(true);
    yield* Waking.listen({
      asleep: () => {
        awake.closeUnsafe();
        platform?.close();
      },
      awake: () => awake.openUnsafe(),
      // lost, a socket would go on for a minute with nothing to say so
      network: () => anew.openUnsafe(),
      inFront: () => {
        if (link === undefined || wasAway(clock.currentTimeMillisUnsafe())) anew.openUnsafe();
      },
    });

    yield* Effect.gen(function* () {
      let misses = 0;
      /** When the connection was lost, or first missed. */
      let since: number | undefined;
      while (true) {
        if (!busy.isOpen()) {
          since = undefined;
          states.set({ _tag: "Idle" });
        }
        yield* busy.await;
        yield* awake.await;
        anew.closeUnsafe();
        latest = undefined;
        const from = yield* Clock.currentTimeMillis;
        if (states.now()._tag !== "Away") states.set({ _tag: "Connecting" });
        const ended = yield* Effect.result(
          Effect.raceFirst(
            connection,
            Effect.andThen(anew.await, Effect.fail(renewed("this program was away"))),
          ),
        );
        const now = yield* Clock.currentTimeMillis;
        since = hasServed() ? now : (since ?? from);
        if (Result.isSuccess(ended) || ended.failure.renewed === true) {
          misses = 0;
          continue;
        }
        const { error, unwanted } = ended.failure;
        yield* Effect.logDebug(error.message);
        // one that it served is no stranger to the relay: its token ran out, and the next is new
        if (unwanted === true && !hasServed()) {
          called.closeUnsafe();
          states.set({ _tag: "Away", since: DateTime.makeUnsafe(since), error });
          yield* giveUp(error);
          yield* Effect.raceAllFirst([called.await, anew.await, Effect.sleep("5 minutes")]);
          continue;
        }
        trouble = error;
        const hasLasted = now - from >= SETTLED;
        // one that lasted is replaced at once, and nobody was away
        if (!hasLasted || !hasServed())
          states.set({ _tag: "Away", since: DateTime.makeUnsafe(since), error });
        if (hasLasted) misses = 0;
        else {
          const pause = Effect.sleep(Math.min(5000, 500 * 1.5 ** misses++));
          yield* Effect.raceFirst(pause, anew.await);
        }
      }
    }).pipe(Effect.forkScoped);

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true;
        for (const { answer, first } of calls.values()) {
          const why = first === undefined ? over : unconfirmed("it was closed first");
          Deferred.doneUnsafe(answer, Exit.fail(why));
        }
        heard([...topics.keys()], Exit.fail(over));
      }),
    );

    // --- the service ----------------------------------------------------------------------------

    return {
      changes: states.stream,
      id,
      publish: (outgoing) => {
        const { topic, message, tag, ttl, prompt = false } = outgoing;
        return message.length > LONGEST
          ? Effect.fail(
              new RelayError({
                reason: { _tag: "TooLong" },
                message: `This message is too long for a relay: ${message.length} characters once sealed, and ${LONGEST} at most`,
              }),
            )
          : Effect.flatMap(Clock.currentTimeMillis, (now) =>
              Effect.asVoid(
                ask("irn_publish", { topic, message, ttl, tag, prompt }, endOf(outgoing, now)),
              ),
            );
      },
      refresh: (topic) => within(refresh(topic)),
      subscribe: (topic, receive) =>
        Effect.gen(function* () {
          if (closed) return yield* over;
          const inbox: Inbox = { queue: yield* Inboxes.make<Delivery>(), unread: new Set() };
          const followed = yield* Effect.acquireRelease(
            Effect.gen(function* () {
              const known = topics.get(topic);
              const followed: Topic = known ?? {
                inboxes: new Set(),
                heard: Deferred.makeUnsafe(),
                given: Latch.makeUnsafe(false),
                size: 0,
                isBehind: false,
              };
              followed.inboxes.add(inbox);
              topics.set(topic, followed);
              stir();
              if (known === undefined && link !== undefined) yield* follow(link, [topic]);
              return followed;
            }),
            (followed) =>
              Effect.suspend(() => {
                followed.inboxes.delete(inbox);
                // those who stay have read it, or will: it is not kept for one who left
                if (followed.inboxes.size > 0) {
                  return Effect.forEach(inbox.unread, (delivery) => done(inbox, delivery), {
                    discard: true,
                  });
                }
                topics.delete(topic);
                followed.given.openUnsafe();
                for (const { read } of inbox.unread) Deferred.doneUnsafe(read, Exit.void);
                settle();
                return link === undefined || topics.size === 0 ? Effect.void : leave(link, topic);
              }),
          );
          yield* Inboxes.reading(
            inbox.queue,
            ({ message }) => receive(message),
            (delivery) => done(inbox, delivery),
          );
          yield* within(Effect.suspend(() => Deferred.await(followed.heard)));
        }),
    } satisfies Relay["Service"];
  });
