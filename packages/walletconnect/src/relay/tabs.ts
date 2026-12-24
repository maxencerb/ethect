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
 * the first → all      a message of the relay, and one that a tab published
 * a tab → the first    this message was read. Only then is the relay told so: a message that only a
 *                      closed tab was waiting for is still there for the next one
 * ```
 *
 * A phone stops a tab that is not in front, and its lock with it: a first tab that does not say
 * within 3 seconds that it heard a question has its lock taken by the tab that asked.
 *
 * What goes between tabs is what goes through the relay: sealed messages, and no key.
 */
import { Deferred, Effect, Exit, Latch, Queue, Schedule, Scope } from "effect";
import { RelayError } from "./errors.ts";
import type { Incoming, Outgoing, Relay } from "./service.ts";

type Question =
  | { readonly _tag: "Publish"; readonly message: Outgoing }
  | { readonly _tag: "Follow"; readonly topic: string }
  | { readonly _tag: "Ping" };

type Problem = { readonly reason: RelayError["reason"]; readonly message: string };

/** What the tabs say to each other. `from` and `to` are tabs, and `call` counts a tab's questions. */
type Said =
  | { readonly _tag: "Ask"; readonly from: string; readonly call: number; readonly ask: Question }
  | { readonly _tag: "Heard"; readonly to: string; readonly call: number }
  | { readonly _tag: "Done"; readonly to: string; readonly call: number; readonly why?: Problem }
  | { readonly _tag: "Leave"; readonly from: string; readonly topic: string }
  /** `id` is of a message to be read: one that a tab published has none. */
  | { readonly _tag: "Message"; readonly message: Incoming; readonly id?: string }
  | { readonly _tag: "Read"; readonly topic: string; readonly id: string }
  | { readonly _tag: "First" };

interface Asked {
  readonly ask: Question;
  readonly done: Deferred.Deferred<void, RelayError>;
  /** Whether the first tab said lately that it is on it. */
  heard: boolean;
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
  readonly scope: Scope.Scope;
  readonly topics: Map<string, Followed>;
}

/** How long the first tab has to say that it heard. */
const PATIENCE = "3 seconds";
/** How often a tab that asks nothing makes sure that there is a first tab. */
const ROUNDS = "20 seconds";

const pauses = Schedule.min([Schedule.exponential("1 second"), Schedule.spaced("1 minute")]);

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
    const me = crypto.randomUUID();
    const said = yield* Queue.unbounded<Said>();
    const asked = new Map<number, Asked>();
    const inboxes = new Map<string, Set<Queue.Queue<Extract<Said, { _tag: "Message" }>>>>();
    let calls = 0;
    let messages = 0;
    /** A channel that is closed throws at whoever writes to it. */
    let closed = false;
    /** Set while this tab is the first. */
    let first: First | undefined;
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

    // --- the first tab --------------------------------------------------------------------------

    const follow = (tab: string, topic: string) =>
      Effect.gen(function* () {
        const { scope, topics } = first!;
        const known = topics.get(topic);
        if (known !== undefined) {
          known.tabs.add(tab);
          // the tab that was to read it may be gone
          if (known.unread !== undefined) {
            say({ _tag: "Message", message: known.unread.message, id: known.unread.id });
          }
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
        say({
          _tag: "Message",
          message: { topic, message: sealed, tag, publishedAt: Math.floor(Date.now() / 1000) },
        });
      });

    /** The questions being answered: a tab asks again while it waits. */
    const running = new Set<string>();
    const answer = ({ ask, call, from }: Extract<Said, { _tag: "Ask" }>, { scope }: First) => {
      say({ _tag: "Heard", to: from, call });
      const name = `${from}:${call}`;
      if (running.has(name)) return Effect.void;
      running.add(name);
      const work =
        ask._tag === "Publish"
          ? publish(ask.message)
          : ask._tag === "Follow"
            ? follow(from, ask.topic)
            : Effect.void;
      return Effect.matchEager(work, {
        onSuccess: () => say({ _tag: "Done", to: from, call }),
        onFailure: ({ message, reason }) =>
          say({ _tag: "Done", to: from, call, why: { reason, message } }),
      }).pipe(Effect.ensuring(Effect.sync(() => running.delete(name))), Effect.forkIn(scope));
    };

    const leave = (tab: string, topic: string) => {
      const followed = first?.topics.get(topic);
      if (followed === undefined) return Effect.void;
      followed.tabs.delete(tab);
      if (followed.tabs.size > 0) return Effect.void;
      first?.topics.delete(topic);
      return Effect.forkIn(Scope.close(followed.scope, Exit.void), scope);
    };

    // --- every tab --------------------------------------------------------------------------------

    const hear = (what: Said): Effect.Effect<unknown> => {
      switch (what._tag) {
        case "Ask":
          return first === undefined ? Effect.void : answer(what, first);
        case "Leave":
          return leave(what.from, what.topic);
        case "Read": {
          const unread = first?.topics.get(what.topic)?.unread;
          return unread?.id === what.id ? Deferred.succeed(unread.read, undefined) : Effect.void;
        }
        case "Heard": {
          const call = what.to === me ? asked.get(what.call) : undefined;
          if (call !== undefined) call.heard = true;
          return Effect.void;
        }
        case "Done": {
          const call = what.to === me ? asked.get(what.call) : undefined;
          if (call === undefined) return Effect.void;
          return Deferred.done(
            call.done,
            what.why === undefined ? Exit.void : Exit.fail(new RelayError(what.why)),
          );
        }
        case "Message":
          return Effect.sync(() => {
            for (const inbox of inboxes.get(what.message.topic) ?? []) {
              Queue.offerUnsafe(inbox, what);
            }
          });
        case "First":
          // it knows nothing of what the one before was asked
          terms++;
          for (const [call, { ask }] of asked) say({ _tag: "Ask", from: me, call, ask });
          return renewed.release;
      }
    };

    const call = (ask: Question) =>
      Effect.suspend(() => {
        const number = ++calls;
        const entry: Asked = { ask, done: Deferred.makeUnsafe(), heard: false };
        const again = Effect.gen(function* () {
          while (true) {
            entry.heard = false;
            say({ _tag: "Ask", from: me, call: number, ask });
            yield* Effect.sleep(PATIENCE);
            if (!entry.heard) yield* silence.open;
          }
        });
        return Effect.acquireUseRelease(
          Effect.sync(() => asked.set(number, entry)),
          () => Effect.raceFirst(Deferred.await(entry.done), again),
          () => Effect.sync(() => asked.delete(number)),
        );
      });

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        channel.onmessage = ({ data }) => void Queue.offerUnsafe(said, data as Said);
      }),
      () =>
        Effect.sync(() => {
          closed = true;
          channel.close();
        }),
    );
    yield* Queue.take(said).pipe(Effect.flatMap(hear), Effect.forever, Effect.forkScoped);

    // --- who is first -----------------------------------------------------------------------------

    /** Waits for the lock, or takes it, and is the first tab until it is taken in turn. */
    const lead = (steal: boolean) =>
      Effect.gen(function* () {
        const got = yield* Deferred.make<void>();
        const lost = yield* Deferred.make<void>();
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const waiting = new AbortController();
            let release = () => {};
            const held = new Promise<void>((resolve) => (release = resolve));
            const ended = () => void Deferred.doneUnsafe(lost, Exit.void);
            locks
              .request(name, steal ? { steal } : { signal: waiting.signal }, () => {
                Deferred.doneUnsafe(got, Exit.void);
                return held;
              })
              .then(ended, ended);
            return () => {
              waiting.abort();
              release();
            };
          }),
          (release) => Effect.sync(release),
        );
        yield* Deferred.await(got);
        const own = yield* Effect.scope;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            first = { scope: own, topics: new Map() };
            running.clear();
            say({ _tag: "First" });
          }),
          () => Effect.sync(() => (first = undefined)),
        );
        yield* Deferred.await(lost);
      }).pipe(Effect.scoped);

    yield* Effect.gen(function* () {
      while (true) {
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

    yield* Effect.sleep(ROUNDS).pipe(
      Effect.andThen(Effect.ignore(call({ _tag: "Ping" }))),
      Effect.forever,
      Effect.forkScoped,
    );

    return {
      id: relay.id,
      publish: (message) => call({ _tag: "Publish", message }),
      subscribe: (topic, receive) =>
        Effect.gen(function* () {
          const inbox = yield* Queue.unbounded<Extract<Said, { _tag: "Message" }>>();
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              inboxes.set(topic, (inboxes.get(topic) ?? new Set()).add(inbox));
            }),
            () =>
              Effect.sync(() => {
                const others = inboxes.get(topic);
                others?.delete(inbox);
                if (others === undefined || others.size > 0) return;
                inboxes.delete(topic);
                say({ _tag: "Leave", from: me, topic });
              }),
          );
          yield* Queue.take(inbox).pipe(
            Effect.flatMap(({ id, message }) =>
              Effect.map(receive(message), () => {
                if (id !== undefined) say({ _tag: "Read", topic, id });
              }),
            ),
            Effect.forever,
            Effect.forkScoped,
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
