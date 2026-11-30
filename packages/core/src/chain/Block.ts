/** New blocks, as one stream per transport that everyone who watches shares. */
import { Context, Duration, Effect, Option, Predicate, Scope, Stream, Tracer } from "effect";
import { ask } from "../internal/ask.ts";
import { newHeads } from "../rpc/namespaces/eth/subscribe.ts";
import { type Error, Subscriptions, Transport } from "../transport/service.ts";
import { inContext } from "../transport/streamContext.ts";
import { advance, type Chain } from "./follow.ts";
import { fromBlock, type Head, latest } from "./heads.ts";

export type { Head } from "./heads.ts";

/** How often to ask a transport that cannot push. `"auto"`, the default, follows the block time. */
export const Interval: Context.Reference<Duration.Input | "auto"> = Context.Reference<
  Duration.Input | "auto"
>("@ethect/core/Block/Interval", { defaultValue: () => "auto" });

/** Half the time between the last two blocks, kept between 250 ms and 4 s. */
const halfBlockTime = (chain: Chain): Duration.Duration => {
  const [before, last] = chain.slice(-2);
  // one block says nothing of how fast they come: the slowest pace, until a second one is seen
  if (before === undefined || last === undefined) return Duration.seconds(4);
  return Duration.clamp(Duration.seconds(Number(last.timestamp - before.timestamp) / 2), {
    minimum: Duration.millis(250),
    maximum: Duration.seconds(4),
  });
};

/** The latest block, asked for again after each pause. */
const polled = (pause: Effect.Effect<void>) =>
  Stream.unfold(Effect.void, (wait) =>
    Effect.map(Effect.andThen(wait, latest), (tip) => [tip, pause] as const),
  );

// A node that answers `eth_subscribe` with an error, or with what is no answer, does not push:
// most wallets, behind a provider that takes subscriptions and has none.
const refusesToPush = (error: Error) =>
  error._tag === "RpcError" || error.reason._tag === "MalformedResponse";

/**
 * The heads a node pushes, with the latest block of each connection: of the first one, so that
 * a watcher has a block at once, and of each one that replaces it, for what was missed while
 * there was none.
 */
const pushed = (
  subscriptions: Subscriptions["Service"],
  otherwise: Stream.Stream<Head | undefined, Error, Transport>,
) =>
  Stream.merge(
    Stream.mapEffect(subscriptions.connections, () => latest),
    newHeads().pipe(
      Stream.map(fromBlock),
      Stream.provideService(Subscriptions, subscriptions),
      // a header that does not read is a failure of the transport, as for a call
      Stream.catch((error) => Stream.fromEffect(ask(Effect.fail(error)))),
      Stream.catchIf(refusesToPush, () => otherwise),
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
    let chain: Chain = [];
    const pause = Effect.suspend(() =>
      Effect.sleep(every === "auto" ? halfBlockTime(chain) : every),
    );
    const tips = Option.match(pushes, {
      onNone: () => polled(pause),
      onSome: (subscriptions) => pushed(subscriptions, polled(pause)),
    });
    return tips.pipe(
      Stream.filter(Predicate.isNotUndefined),
      // One step at a time towards each head the node shows, until it is reached.
      Stream.flatMap((tip) =>
        Stream.paginate(undefined, () =>
          Effect.map(advance(chain, tip), ([next, fresh]) => {
            chain = next;
            const reached = fresh.length === 0 || next.at(-1)?.hash === tip.hash;
            return [fresh, reached ? Option.none() : Option.some(undefined)] as const;
          }),
        ),
      ),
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
