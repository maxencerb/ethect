/**
 * When a wait looks again: at the heads of `Block.watch`, and once more when none comes for a
 * while. A development node mines a block for a transaction, and none after it: a wait that looked
 * at new heads alone would never learn there what changed since.
 */
import { type Duration, Effect, Option, Stream } from "effect";
import * as Block from "../../chain/Block.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type { Error, Transport } from "../../transport/service.ts";

/** A head to look at. */
export interface Tick {
  readonly head: Block.Head;
  /**
   * How many heads so far did not follow the one given before them: a reorg, or a stream that
   * started over. A number that grew since the last head looked at says the chain moved under
   * what was read from it.
   */
  readonly breaks: number;
}

/** The heads of `Block.watch`, and how many did not follow the one before. */
const heads: Stream.Stream<Tick, Error, Transport> = Block.watch.pipe(
  Stream.mapAccum(
    () => ({ last: undefined as Hash.Hash | undefined, breaks: 0 }),
    ({ last, breaks }, head) => {
      const tick = {
        head,
        breaks: last === undefined || head.parentHash === last ? breaks : breaks + 1,
      };
      return [{ last: head.hash, breaks: tick.breaks }, [tick]] as const;
    },
  ),
);

/**
 * The latest head of `Block.watch`, each time a wait is ready for one, and that head again each
 * time none came for as long as `quiet`. A wait that is slower than the blocks looks at the latest
 * head only, and never falls behind. What the heads in between said is kept: `breaks`.
 */
export const ticks = (quiet: Duration.Input): Stream.Stream<Tick, Error, Transport> =>
  heads.pipe(
    Stream.switchMap((tick) => Stream.map(Stream.tick(quiet), () => tick)),
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
  );

/** The first element of a stream. `Block.watch` does not end: neither does what waits on it. */
export const first = <A, E, R>(stream: Stream.Stream<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.flatMap(
    Stream.runHead(stream),
    Option.match({ onNone: () => Effect.never, onSome: (value) => Effect.succeed(value) }),
  );
