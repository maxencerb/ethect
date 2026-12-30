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
import { chainOf, moving } from "../internal/chain.ts";
import { now } from "../internal/now.ts";
import { perTransport } from "../internal/perTransport.ts";
import * as Pushed from "../internal/pushed.ts";
import { LATE } from "../internal/shared.ts";
import type * as Hash from "../primitives/Hash.ts";
import { newHeads } from "../rpc/namespaces/eth/subscribe.ts";
import { type Error, Subscriptions, Transport } from "../transport/service.ts";
import { Staying } from "../transport/staying.ts";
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

/**
 * How often to ask a transport that cannot push. `"auto"`, the default, follows the block time. One that
 * pushes is asked too, once it pushed nothing for four times as long.
 */
export const Interval: Context.Reference<Duration.Input | "auto"> = Context.Reference<
  Duration.Input | "auto"
>("@ethect/core/Block/Interval", { defaultValue: () => "auto" });

/** The fastest and the slowest a transport that cannot push is asked. */
const pace = { minimum: Duration.millis(250), maximum: Duration.seconds(4) };

/**
 * How many pauses of a transport that cannot push go by before one that pushed nothing is asked: two
 * blocks, 16 s at the most.
 */
const SILENT = 4;

/** The most that a node which pushes nothing, and has nothing new, is left alone, in milliseconds. */
const QUIETEST = 120_000;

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
  // more than one block apart where the ones in between were left out
  const blocks = Number(last.number - before.number);
  const seconds = Number(last.timestamp - before.timestamp) / blocks;
  return Duration.clamp(Duration.seconds(seconds / 2), pace);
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

/**
 * The blocks one watcher has seen, and how it is brought up to the heads that come. Those of a run
 * are given to its watchers in the same instant: who joins has the block before the next one given.
 */
const walking = (run?: Run) => {
  let chain: Chain = [];
  /** A block before the first one of the chain. It says the pace, and is no part of the chain. */
  let before: Head | undefined;
  const see = (
    next: Chain,
    fresh: ReadonlyArray<Head>,
    reached: boolean,
    earlier: Head | undefined,
  ) => {
    before = earlier;
    chain = next;
    if (run !== undefined) give(run, fresh);
    return [fresh, reached ? Option.none() : Option.some(undefined)] as const;
  };
  return {
    /** What the pace is read from. */
    known: () => (before === undefined ? chain : [before, ...chain]),
    /** The parent of the first block, when it was read. */
    startsAfter: (parent: Head | undefined) => {
      if (parent !== undefined && parent.hash === chain[0]?.parentHash) before = parent;
    },
    /** One step at a time towards each head the node shows, until it is reached. */
    upTo: <E, R>(tips: Stream.Stream<Head | undefined, E, R>) =>
      tips.pipe(
        Stream.filter(Predicate.isNotUndefined),
        Stream.flatMap((tip) =>
          Stream.paginate(undefined, () =>
            Effect.suspend(() => {
              const last = chain.at(-1);
              // nobody wants the blocks in between: nothing is asked for them, and the chain starts
              // over at the head
              if (run !== undefined && !wantsEvery(run) && last && tip.number > last.number)
                return Effect.succeed(see([tip], [tip], true, last));
              return Effect.map(advance(chain, tip), ([next, fresh]) =>
                see(
                  next,
                  fresh,
                  fresh.length === 0 || next.at(-1)?.hash === tip.hash,
                  next[0] === chain[0] ? before : undefined,
                ),
              );
            }),
          ),
        ),
      ),
  };
};

/**
 * Every block of a transport, from the latest one on: none is skipped while the head is within
 * what is remembered, and after a reorg the new blocks are given from where the chain left
 * the old ones. While no watcher wants every block, each head is given alone.
 */
const heads = (run: Run) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const pushes = yield* Pushed.pusher;
      const every = yield* Interval;
      /** How often a block comes, where the transport was given for a chain that says it. */
      const blockTime = chainOf(yield* Transport)?.blockTime;
      const { known, startsAfter, upTo } = walking(run);
      /** Half the time of a block, or what the program says, in milliseconds. */
      const pauseNow = () =>
        Duration.toMillis(every === "auto" ? halfBlockTime(known(), blockTime) : every);
      const resting = (wait: number) => Effect.andThen(expected(run, wait), Effect.sleep(wait));
      const pause = Effect.suspend(() => resting(pauseNow()));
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
              Effect.map(startsAfter),
              Effect.ignore,
              Effect.andThen(pause),
            );

      const asked = upTo(polled(pause, first));

      /**
       * The latest block of a node that pushes, asked for when it pushed none for a while: some take the
       * subscription and push nothing. A node that pushes on time is not asked.
       *
       * ```text
       * nothing pushed for four pauses    it is asked. While it has nothing new, it is asked again after
       *                                   twice as long each time, up to 2 minutes: the chain is quiet
       * it has a block it did not push    it is asked after each pause, as one that cannot push, until
       *                                   four of them find nothing
       * it does not answer                the same as nothing new: a look fails nobody
       * ```
       */
      const looks = () => {
        let pauses = SILENT;
        let silent = 0;
        return Effect.gen(function* () {
          // an interval of 0 is no pause to double
          const one = Math.max(pauseNow(), 1);
          const wait = Math.min(pauses * one, Math.max(SILENT * one, QUIETEST));
          yield* resting(wait);
          const tip = yield* Effect.orElseSucceed(latest, () => undefined);
          const { number = 0n, hash } = run.latest ?? {};
          // one behind another shows an older block
          if (tip !== undefined && tip.number >= number && tip.hash !== hash) {
            pauses = 1;
            silent = 0;
          } else if ((silent += wait) >= SILENT * one) pauses *= 2;
          return tip;
        });
      };

      /**
       * What a node that pushes gives, connection after connection. On each one, the first one
       * too, the latest block is read once the node has the subscription: no block is mined
       * between the two without being read or pushed, and what was mined while there was no
       * connection is walked up to. Then come the heads the node pushes.
       */
      const pushed = (subscriptions: Subscriptions["Service"]) =>
        Pushed.opened(subscriptions, newHeads).pipe(
          Stream.switchMap((headers) =>
            Stream.fromEffect(latest).pipe(
              Stream.concat(Pushed.orFound(Stream.map(headers, fromBlock), looks)),
              upTo,
              Pushed.untilItGoes,
            ),
          ),
          // a node that does not push is asked instead
          Stream.catchTag("Refused", () => asked),
        );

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
  /** Each watcher, and whether it wants every block or the newest one alone. */
  readonly watchers: Map<Watcher, boolean>;
  /** The last block it gave: the first one a watcher who joins is given. */
  latest: Head | undefined;
  fiber: Fiber.Fiber<void, Error> | undefined;
  /** When it is late, on the clock of `now`: it may ask nothing any more. See {@link join}. */
  due: number;
}

/** Whether one who watches wants every block. */
const wantsEvery = (run: Run) => [...run.watchers.values()].includes(true);

/** Gives blocks to all who watch. */
const give = (run: Run, blocks: ReadonlyArray<Head>) => {
  run.latest = blocks.at(-1) ?? run.latest;
  for (const watcher of run.watchers.keys()) Queue.offerAllUnsafe(watcher, blocks);
};

/** The node is asked again after `wait`, or the run is late. */
const expected = (run: Run, wait: Duration.Input) =>
  Effect.map(now, (at) => {
    run.due = at + Duration.toMillis(wait) + LATE;
  });

/** The run of the moment, while one watches. */
interface Hub {
  current: Run | undefined;
}

/**
 * The runs of each transport: one, or one for each chain that a wallet given for no chain is asked about,
 * beside the one of who follows it wherever its user moves it. Gone with the transport.
 */
const hubsOf = perTransport(() => new Map<number | undefined, Hub>());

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
  hub: Hub,
  watcher: Watcher,
  every: boolean,
  heads: (run: Run) => Stream.Stream<Head, Error>,
): Effect.Effect<Run> =>
  Effect.flatMap(now, (at) => {
    const running = hub.current;
    if (running !== undefined && at < running.due) {
      if (running.latest !== undefined) Queue.offerUnsafe(watcher, running.latest);
      running.watchers.set(watcher, every);
      return Effect.succeed(running);
    }
    const run: Run = {
      watchers: new Map([[watcher, every]]),
      latest: undefined,
      fiber: undefined,
      due: at + LATE,
    };
    hub.current = run;
    return heads(run).pipe(
      Stream.runDrain,
      // A run that fails ends with the watchers it has: the next one starts another, and does
      // not inherit the failure.
      Effect.onExit((exit) =>
        Effect.sync(() => {
          if (hub.current === run) hub.current = undefined;
          for (const each of run.watchers.keys()) {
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
const leave = (hub: Hub, run: Run, watcher: Watcher) =>
  Effect.suspend(() => {
    run.watchers.delete(watcher);
    if (run.watchers.size > 0) return Effect.void;
    if (hub.current === run) hub.current = undefined;
    return run.fiber === undefined ? Effect.void : Fiber.interrupt(run.fiber);
  });

/** The blocks of a transport for one watcher: every one of them, or the newest each time. */
const watching = (every: boolean) =>
  Effect.gen(function* () {
    const transport = yield* Transport;
    const hubs = hubsOf(transport);
    const chainId = moving(transport) ? (yield* Staying)?.id : undefined;
    const hub = hubs.get(chainId) ?? { current: undefined };
    hubs.set(chainId, hub);
    const given = (run: Run) =>
      heads(run).pipe(
        Stream.provideService(Transport, transport),
        // Whoever starts it is inside a span that ends long before the stream does: its
        // requests are spans with no parent, and not the children of a watcher that left.
        inContext<never, never>(Context.omit(Tracer.ParentSpan)),
      );
    return Stream.callback<Head, Error>(
      (watcher) =>
        Effect.acquireRelease(join(hub, watcher, every, given), (run) => leave(hub, run, watcher)),
      { bufferSize: WAITING, strategy: "sliding" },
    );
  });

/**
 * The latest block at once, then every new one: pushed when the transport can, polled
 * otherwise. Shared by all who watch.
 *
 * A node may take the subscription and push nothing. So one that pushed no block for two block times, 16 s
 * at the most, is asked for its latest one. One that pushes on time is not asked.
 *
 * - One subscription or one poller per transport, however many watch. It starts with the
 *   first watcher and stops with the last.
 * - A poller asks every half block time, between 250 ms and 4 s, unless `Interval` says
 *   otherwise. It starts at half the `blockTime` of the chain the transport was given for.
 *   Where no block time is known it reads the parent of the first block once, after giving
 *   that block: the pace is known from the first pause, 1 s on a chain of 2 s blocks.
 * - A node that pushes nothing is asked as often, once it has a block that it did not push. While it has
 *   none, the chain is quiet: it is asked after twice as long each time, up to 2 minutes.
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
    const shared = yield* watching(true);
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
 * - A transport that is polled is asked for its latest block alone: several blocks that came
 *   between two polls are one, the newest. It is the poller of `watch`, when a program has both.
 * - It never fails. A run that fails is a `Result` failure, and the next block runs again. A
 *   defect of a run, or its interruption, ends the stream.
 * - So is a node that does not give its blocks: it is asked again after 1 s, then after twice as
 *   long each time, up to 30 s, until it gives one. Its latest block runs then, also when it is
 *   the one of the last run.
 *
 * {@link Retry} says nothing of it: the pauses are its own, so that each failure is given.
 *
 * It is a watcher of the newest block, a sliding buffer of one, and `Effect.result` around the run.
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
    return Stream.unwrap(watching(false)).pipe(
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
