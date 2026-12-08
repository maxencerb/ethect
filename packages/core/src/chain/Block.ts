/** New blocks, as one stream per transport that everyone who watches shares. */
import { Context, Duration, Effect, Option, Predicate, Scope, Stream, Tracer } from "effect";
import { chainOf } from "../internal/chain.ts";
import * as Pushed from "../internal/pushed.ts";
import type * as Hash from "../primitives/Hash.ts";
import { newHeads } from "../rpc/namespaces/eth/subscribe.ts";
import { type Error, Subscriptions, Transport } from "../transport/service.ts";
import { inContext } from "../transport/streamContext.ts";
import { advance, type Chain } from "./follow.ts";
import { byHash, fromBlock, latest } from "./heads.ts";

/** What a watcher needs of a block: where it is, what it follows, and what its gas costs. */
export interface Head {
  readonly number: bigint;
  readonly hash: Hash.Hash;
  readonly parentHash: Hash.Hash;
  readonly timestamp: bigint;
  /** The base fee of the block, in wei per gas. Absent where a header has none: a chain before London. */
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

/** The latest block, asked for again after each pause. The first pause is `first`'s, given the first block. */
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
 * Every block of a transport, from the latest one on: none is skipped while the head is within
 * what is remembered, and after a reorg the new blocks are emitted from where the chain left
 * the old ones.
 */
const heads = Stream.unwrap(
  Effect.gen(function* () {
    const pushes = yield* Effect.serviceOption(Subscriptions);
    const every = yield* Interval;
    /** How often a block comes, where the transport was given for a chain that says it. */
    const blockTime = chainOf(yield* Transport)?.blockTime;
    let chain: Chain = [];
    /** The parent of the first block polled, when it was read. */
    let parent: Head | undefined;
    /** The blocks the pace is read from: the chain, after the parent of its first block when it is known. */
    const known = () =>
      parent !== undefined && chain[0]?.parentHash === parent.hash ? [parent, ...chain] : chain;
    const pause = Effect.suspend(() =>
      Effect.sleep(every === "auto" ? halfBlockTime(known(), blockTime) : every),
    );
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

    /** One step at a time towards each head the node shows, until it is reached. */
    const upTo = <E, R>(tips: Stream.Stream<Head | undefined, E, R>) =>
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
      );

    const asked = upTo(polled(pause, first));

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
            Stream.concat(Stream.map(headers, fromBlock)),
            upTo,
            Pushed.untilItGoes,
          ),
        ),
        // a node that does not push is asked instead
        Stream.catchTag("Refused", () => asked),
      );

    return Option.match(pushes, { onNone: () => asked, onSome: pushed }).pipe(
      // one block at a time, so that the one kept for a new watcher is the latest alone
      Stream.rechunk(1),
    );
  }),
);

/** The stream of each transport: made by its first watcher, and gone with the transport. */
const shared = new WeakMap<Transport["Service"], Stream.Stream<Head, Error>>();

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
 *   than 256 blocks, or the head more than 256 blocks ahead.
 */
export const watch: Stream.Stream<Head, Error, Transport> = Stream.unwrap(
  Effect.gen(function* () {
    const transport = yield* Transport;
    const known = shared.get(transport);
    if (known !== undefined) return known;
    const made = yield* heads.pipe(
      Stream.provideService(Transport, transport),
      // Whoever starts it is inside a span that ends long before the stream does: its
      // requests are spans with no parent, and not the children of a watcher that left.
      inContext<never, never>(Context.omit(Tracer.ParentSpan)),
      Stream.share({ capacity: "unbounded", replay: 1 }),
      // It is no watcher's own. It keeps nothing of the one that makes it but a scope that
      // holds nothing while nobody watches, and runs with what the one that starts it has:
      // its interval, its clock, its tracer.
      Effect.updateContext<never, Scope.Scope>(() => Context.make(Scope.Scope, Scope.makeUnsafe())),
    );
    // Two who are first at the same time each made one: the first to get here is everyone's.
    const stream = shared.get(transport) ?? made;
    shared.set(transport, stream);
    return stream;
  }),
);
