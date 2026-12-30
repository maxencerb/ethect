/**
 * One relay for all the tabs of an app.
 *
 * Tabs share a store, so they are one client to the relay, and it hands each message to one socket
 * of a client: with a socket in each tab, the answer to one tab goes to another. So one tab holds
 * the relay, the first, and speaks for all of them over a `BroadcastChannel`:
 *
 * ```text
 * a Web Lock           who holds it is the first tab. It is free as soon as that tab is closed,
 *                      and the next one has it: it says so, and each tab asks again for what it wants
 * a tab → the first    publish this, follow this topic, leave it. Answered when the relay has it
 * a tab → the first    drop this message: nobody waits for it. Not written yet, it never is
 * the first → all      a message of the relay, and one that a tab published
 * a tab → the first    this message was read. Only then is the relay told so: a message that only a
 *                      closed tab was waiting for is still there for the next one
 * ```
 *
 * A browser stops a tab that nobody looks at, or keeps it whole for when somebody goes back to it.
 * It tells the tab first, which gives its place up at once. When it is back it asks again for what
 * it wants, as when there is a new first tab. One that was not told is found out: a first tab that
 * does not say within 3 seconds that it heard a question has its lock taken by the tab that asked.
 * What a tab was asked before it was stopped, it does not do when it wakes: whoever asked still
 * asks, or was told since that nothing was sent. Nor does it ask for a message whose time is over.
 *
 * That a message was not sent is only said when one tab alone was ever on it, for one time as the
 * first, and says so. So each time as the first has a name, a message is for the one it names, and
 * what was said of it is said again to who asks again: a question and its answer may cross. When
 * there were two, the first of them may have sent it: the message is asked for again, for as long as
 * it is good.
 *
 * What goes between tabs is what goes through the relay: sealed messages, and no key.
 */
import {
  Clock,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Latch,
  Queue,
  Scope,
  Stream,
} from "effect";
import { endOf } from "./bounds.ts";
import { RelayError } from "./errors.ts";
import * as Locks from "./locks.ts";
import { pauses } from "./pauses.ts";
import * as Inbox from "./inbox.ts";
import type { Incoming, Outgoing, Relay, State } from "./service.ts";
import * as States from "./states.ts";
import * as Waking from "./waking.ts";

type Question =
  | {
      readonly _tag: "Publish";
      readonly message: Outgoing;
      /** The first tab it is for, by its name. Without one, whoever is the first does it. */
      readonly to?: string;
      /** Another tab may have sent it: that it was not sent is no answer, and it is tried again. */
      readonly isAgain?: boolean;
    }
  | { readonly _tag: "Follow"; readonly topic: string }
  | { readonly _tag: "Refresh"; readonly topic: string }
  | { readonly _tag: "Ping" };

/** An error loses its class on its way between two tabs, and so does a time. */
type Problem = { readonly reason: RelayError["reason"]; readonly message: string };

type Standing =
  | Exclude<State, { readonly _tag: "Away" }>
  | { readonly _tag: "Away"; readonly since: number; readonly error: Problem };

const standing = (state: State): Standing =>
  state._tag === "Away"
    ? {
        ...state,
        since: DateTime.toEpochMillis(state.since),
        error: { reason: state.error.reason, message: state.error.message },
      }
    : state;

/**
 * What the tabs say to each other. `from` and `to` are tabs, and `call` counts a tab's questions.
 */
type Said =
  | {
      readonly _tag: "Ask";
      readonly from: string;
      readonly call: number;
      readonly ask: Question;
      /** When it was asked, in milliseconds since 1970: it is asked again for as long as it holds. */
      readonly at: number;
    }
  /** `by` is the name of the first tab. One of an older version of the page says none. */
  | {
      readonly _tag: "Heard";
      readonly to: string;
      readonly call: number;
      readonly by?: string;
      readonly state: Standing;
    }
  /** Where the connection of the first tab stands. */
  | { readonly _tag: "State"; readonly state: Standing }
  | Answer
  | { readonly _tag: "Drop"; readonly from: string; readonly call: number }
  | { readonly _tag: "Leave"; readonly from: string; readonly topic: string }
  /** `id` is of a message to be read: one that a tab published has none. */
  | { readonly _tag: "Message"; readonly message: Incoming; readonly id?: string }
  | { readonly _tag: "Read"; readonly topic: string; readonly id: string }
  | { readonly _tag: "First"; readonly by?: string };

interface Answer {
  readonly _tag: "Done";
  readonly to: string;
  readonly call: number;
  readonly why?: Problem;
}

interface Asked {
  readonly ask: Question;
  /** When there is nothing left to ask, in milliseconds since 1970. */
  readonly until: number;
  readonly done: Deferred.Deferred<void, RelayError>;
  /** Whether the first tab said lately that it is on it. */
  heard: boolean;
  /** The name of the first tab that may be on it. */
  by: string | undefined;
  /**
   * Whether that is not certain, or not the only one: another one was asked since, or this tab was
   * stopped and missed what was said.
   */
  passed: boolean;
}

/** A topic the first tab follows. */
interface Followed {
  readonly scope: Scope.Closeable;
  readonly tabs: Set<string>;
  readonly heard: Deferred.Deferred<void, RelayError>;
  /** The message that no tab has read yet: the relay gives the next one after it. */
  unread?: {
    readonly id: string;
    readonly message: Incoming;
    readonly read: Deferred.Deferred<void>;
  };
}

/** What the first tab has open at the relay. */
interface First {
  /** What it goes by, this time: a tab that is the first once more has another name. */
  readonly name: string;
  readonly scope: Scope.Scope;
  /** Where its connection stands, as it said last: an answer says the same, never an older one. */
  state: Standing;
  readonly topics: Map<string, Followed>;
  /** The questions being answered: a tab asks again while it waits. */
  readonly running: Map<string, Fiber.Fiber<void>>;
  /** What was said of each message, for as long as the message is good. */
  readonly answers: Map<string, { readonly answer: Answer; readonly until: number }>;
}

/** How long the first tab has to say that it heard, in milliseconds. */
const HEARING = 3000;
/** How often a tab that listens, and asks nothing, makes sure that there is a first tab. */
const ROUNDS = "20 seconds";

const over = new RelayError({
  reason: { _tag: "Closed" },
  message:
    "The relay is closed: use it inside the program its layer is given to, or keep the layer open with a ManagedRuntime",
});

const unconfirmed = (why: string) =>
  new RelayError({
    reason: { _tag: "Unconfirmed" },
    message: `No tab says that the relay has this message: ${why}. It may have gone out, and the other side may have it`,
  });

export const make = (
  relay: Relay["Service"],
  platform: {
    readonly locks: LockManager;
    readonly channel: BroadcastChannel;
    readonly name: string;
  },
): Effect.Effect<Relay["Service"], never, Scope.Scope> =>
  Effect.gen(function* () {
    const { channel, locks, name } = platform;
    const scope = yield* Effect.scope;
    const clock = yield* Clock.clockWith(Effect.succeed);
    const me = crypto.randomUUID();
    const said = yield* Queue.unbounded<Said>();
    const states = yield* States.make;
    const stand = (state: Standing) =>
      states.set(
        state._tag === "Away"
          ? {
              ...state,
              since: DateTime.makeUnsafe(state.since),
              error: new RelayError(state.error),
            }
          : state,
      );
    const asked = new Map<number, Asked>();
    const inboxes = new Map<string, Set<Inbox.Inbox<Extract<Said, { _tag: "Message" }>>>>();
    let calls = 0;
    let messages = 0;
    /** A channel that is closed throws at whoever writes to it. */
    let closed = false;
    /** Set while this tab is the first. */
    let first: First | undefined;
    /** The name of the first tab there is, when this one knows. */
    let leader: string | undefined;
    const silence = Latch.makeUnsafe(false);
    /** How many times a tab became the first, and what lets those go who wait for the next time. */
    let terms = 0;
    const renewed = Latch.makeUnsafe(false);

    // A channel gives nothing to the tab that writes to it, which is a tab like the others here.
    const say = (what: Said) => {
      if (closed) return;
      channel.postMessage(what);
      Queue.offerUnsafe(said, what);
    };
    /** Notes that a first tab may be on it. */
    const mayBeOn = (entry: Asked, name: string) => {
      entry.by ??= name;
      entry.passed ||= entry.by !== name;
    };
    /** A tab that was stopped has its timers late: what is over by now is not asked again. */
    const askFor = (call: number, entry: Asked) => {
      const at = clock.currentTimeMillisUnsafe();
      if (at >= entry.until) {
        const error = unconfirmed("the message is no longer good");
        return void Deferred.doneUnsafe(entry.done, Exit.fail(error));
      }
      if (leader !== undefined) mayBeOn(entry, leader);
      const ask =
        entry.ask._tag === "Publish"
          ? { ...entry.ask, isAgain: entry.passed, ...(leader === undefined ? {} : { to: leader }) }
          : entry.ask;
      say({ _tag: "Ask", from: me, call, ask, at });
    };

    /** A topic may be wanted by another tab too: it is left, and not dropped. */
    const giveUp = (call: number, { ask }: Asked) => {
      if (ask._tag === "Publish") say({ _tag: "Drop", from: me, call });
    };

    // --- the first tab --------------------------------------------------------------------------

    /** Hands over once more what no tab has read: the one that was to may be gone. */
    const remind = ({ unread }: Followed) => {
      if (unread !== undefined) say({ _tag: "Message", message: unread.message, id: unread.id });
    };

    const follow = (tab: string, topic: string) =>
      Effect.gen(function* () {
        const { scope, topics } = first!;
        const known = topics.get(topic);
        if (known !== undefined) {
          known.tabs.add(tab);
          remind(known);
          return yield* Deferred.await(known.heard);
        }
        const followed: Followed = {
          scope: yield* Scope.fork(scope),
          tabs: new Set([tab]),
          heard: Deferred.makeUnsafe(),
        };
        topics.set(topic, followed);
        const exit = yield* relay
          .subscribe(topic, (message) =>
            Effect.suspend(() => {
              const read = Deferred.makeUnsafe<void>();
              const id = `${me}:${++messages}`;
              followed.unread = { id, message, read };
              say({ _tag: "Message", message, id });
              return Effect.map(Deferred.await(read), () => delete followed.unread);
            }),
          )
          .pipe(Scope.provide(followed.scope), Effect.exit);
        if (Exit.isFailure(exit) && topics.get(topic) === followed) {
          topics.delete(topic);
          yield* Scope.close(followed.scope, exit);
        }
        yield* Deferred.done(followed.heard, exit);
        return yield* exit;
      });

    const publish = (message: Outgoing) =>
      Effect.map(relay.publish(message), () => {
        const { topic, message: sealed, tag } = message;
        // The relay does not say to a client what the client said: the other tabs would not know.
        const publishedAt = Math.floor(clock.currentTimeMillisUnsafe() / 1000);
        say({ _tag: "Message", message: { topic, message: sealed, tag, publishedAt } });
      });

    const refresh = (topic: string) =>
      Effect.suspend(() => {
        const known = first?.topics.get(topic);
        if (known !== undefined) remind(known);
        return relay.refresh(topic);
      });

    const work = (from: string, ask: Question): Effect.Effect<void, RelayError> => {
      switch (ask._tag) {
        case "Publish":
          return publish(ask.message);
        case "Follow":
          return follow(from, ask.topic);
        case "Refresh":
          return refresh(ask.topic);
        default:
          return Effect.void;
      }
    };

    const answer = (
      { ask, call, from }: Extract<Said, { _tag: "Ask" }>,
      { answers, name, running, scope, state }: First,
    ) => {
      say({ _tag: "Heard", to: from, call, by: name, state });
      const isMessage = ask._tag === "Publish";
      if (isMessage && ask.to !== undefined && ask.to !== name) return Effect.void;
      const key = `${from}:${call}`;
      if (running.has(key)) return Effect.void;
      const known = answers.get(key)?.answer;
      const isTriedAgain =
        known?.why?.reason._tag === "Unreachable" && isMessage && ask.isAgain === true;
      if (known !== undefined && !isTriedAgain) return Effect.sync(() => say(known));
      const end = (why?: Problem) => {
        const answer: Answer = {
          _tag: "Done",
          to: from,
          call,
          ...(why === undefined ? {} : { why }),
        };
        if (isMessage) remember(answers, key, answer, ask.message);
        say(answer);
      };
      return Effect.matchEager(work(from, ask), {
        onSuccess: () => end(),
        onFailure: ({ message, reason }) => end({ reason, message }),
      }).pipe(
        Effect.ensuring(Effect.sync(() => running.delete(key))),
        Effect.forkIn(scope),
        Effect.map((fiber) => running.set(key, fiber)),
      );
    };

    const remember = (
      answers: First["answers"],
      key: string,
      answer: Answer,
      message: Outgoing,
    ) => {
      const now = clock.currentTimeMillisUnsafe();
      for (const [old, { until }] of answers) if (until <= now) answers.delete(old);
      answers.set(key, { answer, until: endOf(message, now) });
    };

    /** Ends what is done for a message: one that no socket took is never sent then. */
    const drop = (key: string) => {
      first?.running.get(key)?.interruptUnsafe();
      first?.running.delete(key);
    };

    const leave = (tab: string, topic: string) => {
      const followed = first?.topics.get(topic);
      if (followed === undefined) return Effect.void;
      followed.tabs.delete(tab);
      if (followed.tabs.size > 0) return Effect.void;
      first?.topics.delete(topic);
      return Effect.forkIn(Scope.close(followed.scope, Exit.void), scope);
    };

    // --- every tab -------------------------------------------------------------------------------

    const hear = (what: Said): Effect.Effect<unknown> => {
      switch (what._tag) {
        case "Ask":
          return first === undefined || clock.currentTimeMillisUnsafe() - what.at > HEARING
            ? Effect.void
            : answer(what, first);
        case "Drop":
          return Effect.sync(() => drop(`${what.from}:${what.call}`));
        case "Leave":
          return leave(what.from, what.topic);
        case "Read": {
          const unread = first?.topics.get(what.topic)?.unread;
          return unread?.id === what.id ? Deferred.succeed(unread.read, undefined) : Effect.void;
        }
        case "Heard": {
          leader = what.by;
          const call = what.to === me ? asked.get(what.call) : undefined;
          if (call === undefined) return Effect.void;
          call.heard = true;
          // one that has no name may be another one each time
          if (what.by === undefined) call.passed = true;
          else mayBeOn(call, what.by);
          stand(what.state);
          return Effect.void;
        }
        case "Done": {
          const call = what.to === me ? asked.get(what.call) : undefined;
          if (call === undefined) return Effect.void;
          if (what.why === undefined) return Deferred.succeed(call.done, undefined);
          const error = new RelayError(what.why);
          if (!call.passed || call.ask._tag !== "Publish" || error.reason._tag === "Unconfirmed") {
            return Deferred.fail(call.done, error);
          }
          // it may have been sent all the same, by this tab or another one: it is asked again
          return error.reason._tag === "Unreachable"
            ? Effect.void
            : Deferred.fail(call.done, unconfirmed(error.message));
        }
        case "State":
          return Effect.sync(() => stand(what.state));
        case "Message":
          return Effect.sync(() => {
            for (const inbox of inboxes.get(what.message.topic) ?? []) {
              Queue.offerUnsafe(inbox, what);
            }
          });
        case "First":
          // it knows nothing of what the one before was asked
          leader = what.by;
          terms++;
          for (const [call, entry] of asked) askFor(call, entry);
          return renewed.release;
        default:
          return Effect.void;
      }
    };

    const call = (ask: Question) =>
      Effect.suspend(() => {
        if (closed) return Effect.fail(over);
        const number = ++calls;
        const entry: Asked = {
          ask,
          until:
            ask._tag === "Publish" ? endOf(ask.message, clock.currentTimeMillisUnsafe()) : Infinity,
          done: Deferred.makeUnsafe(),
          heard: false,
          by: undefined,
          passed: false,
        };
        const again = Effect.gen(function* () {
          while (true) {
            entry.heard = false;
            askFor(number, entry);
            yield* Effect.sleep(HEARING);
            if (!entry.heard) yield* silence.open;
          }
        });
        return Effect.acquireUseRelease(
          Effect.sync(() => asked.set(number, entry)),
          () => Effect.raceFirst(Deferred.await(entry.done), again),
          () =>
            Effect.sync(() => {
              asked.delete(number);
              // given up, a message that was not sent yet is not to be sent later
              if (!Deferred.isDoneUnsafe(entry.done)) giveUp(number, entry);
            }),
        );
      });

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        channel.onmessage = ({ data }) => void Queue.offerUnsafe(said, data as Said);
      }),
      () =>
        Effect.sync(() => {
          for (const [call, entry] of asked) giveUp(call, entry);
          closed = true;
          channel.close();
          for (const { ask, done } of asked.values()) {
            // a tab may be on it that did not say so yet
            const isSent = ask._tag === "Publish";
            const why = isSent ? unconfirmed("this tab was closed first") : over;
            Deferred.doneUnsafe(done, Exit.fail(why));
          }
        }),
    );
    yield* Queue.take(said).pipe(
      Effect.flatMap((what) =>
        // Anything of this site can write to the channel: what is no word of the tabs is ignored.
        Effect.catchDefect(
          Effect.suspend(() => hear(what)),
          () => Effect.logDebug("Ignored what is no word between tabs"),
        ),
      ),
      Effect.forever,
      Effect.forkScoped,
    );

    // --- who is first ----------------------------------------------------------------------------

    /** Open while the browser lets this tab run. */
    const awake = Latch.makeUnsafe(true);
    /** Gives up the lock, or the wait for it. */
    let release = () => {};
    yield* Waking.listen({
      asleep: () => {
        awake.closeUnsafe();
        release();
      },
      awake: () => {
        if (awake.isOpen()) return;
        awake.openUnsafe();
        // Asked again, a message may be sent now. What the first tab said of it before, that nothing
        // was sent, may be on its way still.
        for (const entry of asked.values()) entry.passed = true;
        // what was said meanwhile may never come: the first tab may be another one
        Queue.offerUnsafe(said, { _tag: "First" });
        if (inboxes.size === 0) states.set({ _tag: "Idle" });
      },
    });

    /** Waits for the lock, or takes it, and is the first tab until it is taken in turn. */
    const lead = (steal: boolean) =>
      Effect.gen(function* () {
        const lock = yield* Locks.request(locks, name, steal);
        let isGivenUp = false;
        release = () => {
          isGivenUp = true;
          lock.release();
        };
        const isRefused = yield* Effect.raceFirst(
          Effect.as(lock.got, false),
          Effect.as(lock.lost, true),
        );
        if (isRefused && isGivenUp) return;
        // a page that may have no locks is alone: it shares its store with nobody either
        const lost = isRefused ? Effect.never : lock.lost;
        const own = yield* Effect.scope;
        const mine = yield* Effect.acquireRelease(
          Effect.sync(() => {
            first = {
              name: crypto.randomUUID(),
              scope: own,
              state: { _tag: "Idle" },
              topics: new Map(),
              running: new Map(),
              answers: new Map(),
            };
            say({ _tag: "First", by: first.name });
            return first;
          }),
          () => Effect.sync(() => (first = undefined)),
        );
        yield* Stream.runForEach(relay.changes, (state) =>
          Effect.sync(() => {
            mine.state = standing(state);
            say({ _tag: "State", state: mine.state });
          }),
        ).pipe(Effect.forkScoped);
        yield* lost;
      }).pipe(Effect.scoped);

    yield* Effect.gen(function* () {
      while (true) {
        yield* awake.await;
        silence.closeUnsafe();
        const silent = yield* Effect.raceFirst(
          Effect.as(lead(false), false),
          Effect.as(silence.await, true),
        );
        if (silent) {
          yield* Effect.logDebug("The first tab does not answer: this one takes its place");
          yield* lead(true);
        }
      }
    }).pipe(Effect.forkScoped);

    const ping = Effect.suspend(() =>
      inboxes.size === 0 ? Effect.void : Effect.ignore(call({ _tag: "Ping" })),
    );
    yield* Effect.sleep(ROUNDS).pipe(Effect.andThen(ping), Effect.forever, Effect.forkScoped);

    return {
      changes: states.stream,
      id: relay.id,
      publish: (message) =>
        Effect.suspend(() => {
          const now = clock.currentTimeMillisUnsafe();
          // it goes with the message: whichever tab sends it, it is not after that
          const until = endOf(message, now);
          return Effect.timeoutOrElse(call({ _tag: "Publish", message: { ...message, until } }), {
            duration: Math.max(0, until - now),
            orElse: () => Effect.fail(unconfirmed("the message is no longer good")),
          });
        }),
      // the first tab is done once one of the tabs read what came, and this one may be another
      refresh: (topic) =>
        Effect.flatMap(call({ _tag: "Refresh", topic }), () =>
          Inbox.allRead(inboxes.get(topic) ?? []),
        ),
      subscribe: (topic, receive) =>
        Effect.gen(function* () {
          const inbox = yield* Inbox.make<Extract<Said, { _tag: "Message" }>>();
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              inboxes.set(topic, (inboxes.get(topic) ?? new Set()).add(inbox));
            }),
            () =>
              Effect.sync(() => {
                Queue.shutdownUnsafe(inbox);
                const others = inboxes.get(topic);
                others?.delete(inbox);
                if (others === undefined || others.size > 0) return;
                inboxes.delete(topic);
                say({ _tag: "Leave", from: me, topic });
              }),
          );
          yield* Inbox.reading(
            inbox,
            ({ message }) => receive(message),
            ({ id }) =>
              Effect.sync(() => {
                if (id !== undefined) say({ _tag: "Read", topic, id });
              }),
          );
          const follow = call({ _tag: "Follow", topic });
          let term = terms;
          yield* follow;
          yield* Effect.gen(function* () {
            while (true) {
              if (term === terms) yield* renewed.await;
              term = terms;
              yield* Effect.ignore(Effect.retry(follow, pauses));
            }
          }).pipe(Effect.forkScoped);
        }),
    };
  });
