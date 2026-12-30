/**
 * New blocks, as one stream per transport that everyone who watches shares, and the block of a time.
 */
import {
  type Cause,
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Predicate,
  Queue,
  Result,
  Stream,
  Tracer,
} from "effect";
import { chainOf } from "../internal/chain.ts";
import { now } from "../internal/now.ts";
import { perTransport } from "../internal/perTransport.ts";
import * as Pushed from "../internal/pushed.ts";
import { LATE } from "../internal/shared.ts";
import type * as Hash from "../primitives/Hash.ts";
import { newHeads } from "../rpc/namespaces/eth/subscribe.ts";
import { type Error, Subscriptions, Transport } from "../transport/service.ts";
import { inContext } from "../transport/streamContext.ts";
import { advance, type Chain } from "./follow.ts";
import { byHash, fromBlock, latest } from "./heads.ts";
import { again, Retry } from "./retry.ts";

export { at } from "./at.ts";
export { BlockNotFound as NotFound } from "./errors.ts";
export { Retry } from "./retry.ts";

/** What a watcher needs of a block: where it is, what it follows, and what its gas costs. */
export interface Head {
  readonly number: bigint;
  readonly hash: Hash.Hash;
  readonly parentHash: Hash.Hash;
  readonly timestamp: bigint;
  /**
   * The base fee of the block, in wei per gas. Absent where a header has none: a chain before
   * London.
   */
  readonly baseFeePerGas?: bigint;
}

/** How often to ask a transport that cannot push. `"auto"`, the default, follows the block time. */
export const Interval: Context.Reference<Duration.Input | "auto"> = Context.Reference<
  Duration.Input | "auto"
>("@ethect/core/Block/Interval", { defaultValue: () => "auto" });

/** The fastest and the slowest a transport that cannot push is asked. */
const pace = { minimum: Duration.millis(250), maximum: Duration.seconds(4) };

/**
 * Half the time between the last two blocks known, kept between 250 ms and 4 s. One block
 * says nothing of how fast they come: until a second one is known it is half the block time
 * the chain says, and the slowest pace for a chain that says none.
 */
const halfBlockTime = (
  known: ReadonlyArray<Head>,
  blockTime: Duration.Duration | undefined,
): Duration.Duration => {
  const [before, last] = known.slice(-2);
  if (before === undefined || last === undefined) {
    return blockTime === undefined
      ? pace.maximum
      : Duration.clamp(Duration.millis(Duration.toMillis(blockTime) / 2), pace);
  }
  return Duration.clamp(Duration.seconds(Number(last.timestamp - before.timestamp) / 2), pace);
};

/**
 * The latest block, asked for again after each pause. The first pause is `first`'s, given the first
 * block.
 */
const polled = <E, R>(
  pause: Effect.Effect<void>,
  first: (tip: Head | undefined) => Effect.Effect<void, E, R>,
) =>
  Stream.unfold(undefined as Effect.Effect<void, E, R> | undefined, (wait) =>
    Effect.map(
      wait === undefined ? latest : Effect.andThen(wait, latest),
      (tip) => [tip, wait === undefined ? first(tip) : pause] as const,
    ),
  );

/** The blocks one watcher has seen, and how it is brought up to the heads that come. */
const walking = () => {
  let chain: Chain = [];
  return {
    seen: () => chain,
    /** One step at a time towards each head the node shows, until it is reached. */
    upTo: <E, R>(tips: Stream.Stream<Head | undefined, E, R>) =>
      tips.pipe(
        Stream.filter(Predicate.isNotUndefined),
        Stream.flatMap((tip) =>
          Stream.paginate(undefined, () =>
            Effect.map(advance(chain, tip), ([next, fresh]) => {
              chain = next;
              const reached = fresh.length === 0 || next.at(-1)?.hash === tip.hash;
              return [fresh, reached ? Option.none() : Option.some(undefined)] as const;
            }),
          ),
        ),
      ),
  };
};

/**
 * Every block of a transport, from the latest one on: none is skipped while the head is within
 * what is remembered, and after a reorg the new blocks are emitted from where the chain left
 * the old ones.
 */
const heads = (run: Run) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const pushes = yield* Pushed.pusher;
      const every = yield* Interval;
      /** How often a block comes, where the transport was given for a chain that says it. */
      const blockTime = chainOf(yield* Transport)?.blockTime;
      const { seen, upTo } = walking();
      /** The parent of the first block polled, when it was read. */
      let parent: Head | undefined;
      /**
       * The blocks the pace is read from: the chain, after the parent of its first block when it is
       * known.
       */
      const known = () =>
        parent !== undefined && seen()[0]?.parentHash === parent.hash
          ? [parent, ...seen()]
          : seen();
      const pause = Effect.suspend(() => {
        const wait = every === "auto" ? halfBlockTime(known(), blockTime) : every;
        return Effect.andThen(expected(run, wait), Effect.sleep(wait));
      });
      /**
       * Before the first pause, when it follows the block time, the parent of the first block is
       * read once: two blocks say the pace from the first pause on, where one says nothing. A
       * node that does not give it leaves the slowest pace until a second block is polled. A
       * chain that says its block time is not asked: the first pause is half of it.
       */
      const first = (tip: Head | undefined) =>
        every !== "auto" || tip === undefined || blockTime !== undefined
          ? pause
          : byHash(tip.parentHash).pipe(
              Effect.tap((head) =>
                Effect.sync(() => {
                  parent = head;
                }),
              ),
              Effect.ignore,
              Effect.andThen(pause),
            );

      const asked = upTo(polled(pause, first));

      /**
       * What a node that pushes gives, connection after connection. On each one, the first one
       * too, the latest block is read once the node has the subscription: no block is mined
       * between the two without being read or pushed, and what was mined while there was no
       * connection is walked up to. Then come the heads the node pushes.
       */
      const pushed = (subscriptions: Subscriptions["Service"]) => {
        // nobody knows when a node has a block to push
        run.due = Infinity;
        return Pushed.opened(subscriptions, newHeads).pipe(
          Stream.switchMap((headers) =>
            Stream.fromEffect(latest).pipe(
              Stream.concat(Stream.map(headers, fromBlock)),
              upTo,
              Pushed.untilItGoes,
            ),
          ),
          // a node that does not push is asked instead
          Stream.catchTag("Refused", () => asked),
        );
      };

      return Option.match(pushes, { onNone: () => asked, onSome: pushed });
    }),
  );

/**
 * How many blocks wait for a watcher that is slow: 17 minutes of a chain of four blocks a second. The
 * oldest go first, and the stream starts over from the next.
 */
const WAITING = 4096;

/** Where a watcher is given the blocks: its own queue, as long as it wants them. */
type Watcher = Queue.Queue<Head, Error | Cause.Done>;

/** One run of the stream of a transport: from its first watcher to its last. */
interface Run {
  readonly watchers: Set<Watcher>;
  /** The last block it gave: the first one a watcher who joins is given. */
  latest: Head | undefined;
  fiber: Fiber.Fiber<void, Error> | undefined;
  /** When it is late, on the clock of `now`: it may ask nothing any more. See {@link join}. */
  due: number;
}

/** The node is asked again after `wait`, or the run is late. */
const expected = (run: Run, wait: Duration.Input) =>
  Effect.map(now, (at) => {
    run.due = at + Duration.toMillis(wait) + LATE;
  });

/** The run of each transport, while one watches. Gone with the transport. */
const hubOf = perTransport((): { current: Run | undefined } => ({ current: undefined }));

/**
 * Joins the run of the moment, or starts one. A run is the one stream of a transport, run once
 * and given to every watcher's queue: it is not the fan-out of `Stream.share`, which brings a
 * `PubSub` into every program that waits for a transaction.
 *
 * Nobody joins a run that is late. A server that runs each request apart, as Cloudflare Workers
 * do, stops the timers of a request that is over: what it polled is never asked again. A run that
 * was only slow goes on for the watchers it has.
 */
const join = (
  hub: { current: Run | undefined },
  watcher: Watcher,
  heads: (run: Run) => Stream.Stream<Head, Error>,
): Effect.Effect<Run> =>
  Effect.flatMap(now, (at) => {
    const running = hub.current;
    if (running !== undefined && at < running.due) {
      if (running.latest !== undefined) Queue.offerUnsafe(watcher, running.latest);
      running.watchers.add(watcher);
      return Effect.succeed(running);
    }
    const run: Run = {
      watchers: new Set([watcher]),
      latest: undefined,
      fiber: undefined,
      due: at + LATE,
    };
    hub.current = run;
    return heads(run).pipe(
      Stream.runForEachArray((given) =>
        Effect.sync(() => {
          run.latest = given.at(-1);
          for (const each of run.watchers) Queue.offerAllUnsafe(each, given);
        }),
      ),
      // A run that fails ends with the watchers it has: the next one starts another, and does
      // not inherit the failure.
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (hub.current === run) hub.current = undefined;
          for (const each of run.watchers) {
            if (Exit.isSuccess(exit)) Queue.endUnsafe(each);
            else Queue.failCauseUnsafe(each, exit.cause);
          }
        }),
      ),
      // It is no watcher's own, and runs with what the one that starts it has: its interval,
      // its clock, its tracer.
      Effect.forkDetach,
      Effect.map((fiber) => {
        run.fiber = fiber;
        return run;
      }),
    );
  });

/** Leaves a run. The last watcher to leave stops it: its requests, or its subscription. */
const leave = (hub: { current: Run | undefined }, run: Run, watcher: Watcher) =>
  Effect.suspend(() => {
    run.watchers.delete(watcher);
    if (run.watchers.size > 0) return Effect.void;
    if (hub.current === run) hub.current = undefined;
    return run.fiber === undefined ? Effect.void : Fiber.interrupt(run.fiber);
  });

/**
 * The latest block at once, then every new one: pushed when the transport can, polled
 * otherwise. Shared by all who watch.
 *
 * - One subscription or one poller per transport, however many watch. It starts with the
 *   first watcher and stops with the last.
 * - A poller asks every half block time, between 250 ms and 4 s, unless `Interval` says
 *   otherwise. It starts at half the `blockTime` of the chain the transport was given for.
 *   Where no block time is known it reads the parent of the first block once, after giving
 *   that block: the pace is known from the first pause, 1 s on a chain of 2 s blocks.
 * - No block is skipped: when the head moved by more than one block, the ones in between are
 *   read and emitted in order, up to 256 of them.
 * - A reorg is not hidden: the new blocks are emitted from the common ancestor, so a number
 *   can come twice. A block whose `parentHash` is not the hash of the one before it says so.
 * - A block whose parent was never emitted means the stream started over: the reorg was deeper
 *   than 256 blocks, the head more than 256 blocks ahead, or you more than 4,096 blocks behind.
 * - A node that fails ends the stream, for all who watch. With {@link Retry} it asks again, and
 *   goes on after the last block it gave: none is skipped, up to 256 of them.
 */
export const watch: Stream.Stream<Head, Error, Transport> = Stream.unwrap(
  Effect.gen(function* () {
    const transport = yield* Transport;
    const hub = hubOf(transport);
    const given = (run: Run) =>
      heads(run).pipe(
        Stream.provideService(Transport, transport),
        // Whoever starts it is inside a span that ends long before the stream does: its
        // requests are spans with no parent, and not the children of a watcher that left.
        inContext<never, never>(Context.omit(Tracer.ParentSpan)),
      );
    const shared = Stream.callback<Head, Error>(
      (watcher) =>
        Effect.acquireRelease(join(hub, watcher, given), (run) => leave(hub, run, watcher)),
      { bufferSize: WAITING, strategy: "sliding" },
    );
    // One that goes on after a failure joins the next run, which starts at the latest block: it
    // walks there from the last block it gave.
    return (yield* Retry) === undefined ? shared : again(walking().upTo(shared));
  }),
);

/** How long a node that does not give its blocks is left alone, at first and at most. */
const away = { first: Duration.seconds(1), most: Duration.seconds(30) };

/**
 * Runs an effect at the latest block, then at each new one, and gives what each run ended with.
 *
 * - One run at a time. The blocks that come meanwhile are skipped, but for the newest.
 * - It never fails. A run that fails is a `Result` failure, and the next block runs again. A
 *   defect of a run, or its interruption, ends the stream.
 * - So is a node that does not give its blocks: it is asked again after 1 s, then after twice as
 *   long each time, up to 30 s, until it gives one. Its latest block runs then, also when it is
 *   the one of the last run.
 *
 * {@link Retry} says nothing of it: the pauses are its own, so that each failure is given.
 *
 * It is `watch`, a sliding buffer of one block, and `Effect.result` around the run.
 */
export const refresh = <A, E, R>(
  run: (head: Head) => Effect.Effect<A, E, R>,
): Stream.Stream<Result.Result<A, E | Error>, never, R | Transport> =>
  Stream.suspend(() => {
    let pause = away.first;
    const wait = Effect.suspend(() => {
      const now = pause;
      pause = Duration.min(Duration.times(pause, 2), away.most);
      return Effect.sleep(now);
    });
    return watch.pipe(
      Stream.provideService(Retry, undefined),
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      Stream.mapEffect((head) => {
        pause = away.first;
        return Effect.result(run(head));
      }),
      Stream.catch((error) => Stream.succeed(Result.fail(error))),
      Stream.concat(Stream.fromEffectDrain(wait)),
      Stream.forever,
    );
  });
