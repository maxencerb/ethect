/**
 * The nonces of the operations a program has on their way.
 *
 * An account has one series of nonces per key, and an operation waits for the one before it in
 * its series. A lane is one of those series. Operations sent at the same time each have a lane,
 * and one sent once the others are over is on the first lane again:
 *
 * ```text
 * nothing on its way           lane 0
 * lane 0 is taken              lane 1, and so on
 * an operation is settled      its lane is free
 * ```
 *
 * The first nonce of a key writes a slot of the entry point that was empty, which costs 17,100
 * gas more than the next ones: keys are used again rather than drawn at random.
 */
import { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { nonceOf } from "../operation/reads.ts";
import type { SmartAccount } from "../SmartAccount.ts";

export interface Lane {
  readonly key: bigint;
  taken: boolean;
  /** The nonce after the last one that was used here: a node may be a block behind. */
  next: bigint;
}

/** An operation on its way. */
export interface Flight {
  readonly lane: Lane;
  readonly nonce: bigint;
  /** The block at which it was sent: what it logs is not before. */
  readonly since: bigint;
  /** Whether its nonce was seen used, with no trace of it, at the last look. */
  missing: boolean;
}

type Asked<A> = Effect.Effect<A, AbiError | Error, Transport>;

export interface Lanes {
  /** Runs `use` on a free lane, other than `passing`. The lane is free again if it fails. */
  readonly on: <A, E, R>(
    use: (lane: Lane) => Effect.Effect<A, E, R>,
    passing?: Lane,
  ) => Effect.Effect<A, E | AbiError | Error, R | Transport>;
  /** The nonce the chain expects next on a lane: an operation that has a lower one is over. */
  readonly expected: (lane: Lane) => Asked<bigint>;
  /** The nonce of the next operation of a lane. */
  readonly nonce: (lane: Lane) => Asked<bigint>;
  readonly sent: (hash: Hash.Hash, flight: Omit<Flight, "missing">) => void;
  readonly flight: (hash: Hash.Hash) => Flight | undefined;
  /** It is over: its lane is free. `dropped` is remembered, for who asks again. */
  readonly settled: (hash: Hash.Hash, dropped?: boolean) => void;
  readonly dropped: (hash: Hash.Hash) => boolean;
}

export const make = (account: SmartAccount, first: bigint): Lanes => {
  const { address, entryPoint, nonceKey = (lane: bigint) => lane } = account;
  const lanes: Array<Lane> = [];
  // The operations whose end nobody has seen, and among them those that still have their lane.
  const flights = new Map<Hash.Hash, Flight>();
  const holding = new Map<Hash.Hash, Flight>();
  const gone = new Set<Hash.Hash>();

  const expected = ({ key }: Lane): Asked<bigint> => nonceOf(entryPoint, address, key);

  /**
   * A lane nothing is on. When there is none, the oldest operation may be over without anybody
   * having waited for it: its lane is taken if its nonce is used, and a new one is made if not.
   *
   * A lane is marked in the step that finds it, so that two sends never take the same one. Only
   * the question to the node can be interrupted.
   */
  const take = Effect.fnUntraced(function* (
    passing: Lane | undefined,
    restore: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>,
  ) {
    const idle = lanes.find((lane) => !lane.taken && lane !== passing);
    if (idle !== undefined) {
      idle.taken = true;
      return idle;
    }
    const [oldest] = holding;
    if (oldest !== undefined && oldest[1].lane !== passing) {
      const [hash, flight] = oldest;
      // the lane is ours while we look: another send looks at the next operation
      holding.delete(hash);
      const back = () => {
        // who waits for the operation may have seen its end meanwhile
        if (flights.has(hash)) holding.set(hash, flight);
        else flight.lane.taken = false;
      };
      const read = yield* Effect.onError(restore(expected(flight.lane)), () => Effect.sync(back));
      if (read > flight.nonce) return flight.lane;
      back();
    }
    const lane = { key: nonceKey(first + BigInt(lanes.length)), taken: true, next: 0n };
    lanes.push(lane);
    return lane;
  });

  return {
    expected,
    nonce: (lane) => Effect.map(expected(lane), (read) => (read > lane.next ? read : lane.next)),
    on: (use, passing) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.flatMap(take(passing, restore), (lane) =>
          Effect.onError(restore(use(lane)), () =>
            Effect.sync(() => {
              lane.taken = false;
            }),
          ),
        ),
      ),
    sent: (hash, sent) => {
      const flight = { ...sent, missing: false };
      flight.lane.next = flight.nonce + 1n;
      flights.set(hash, flight);
      holding.set(hash, flight);
    },
    flight: (hash) => flights.get(hash),
    dropped: (hash) => gone.has(hash),
    settled: (hash, dropped = false) => {
      if (dropped) gone.add(hash);
      flights.delete(hash);
      const flight = holding.get(hash);
      // another operation may have its lane by now
      if (flight === undefined) return;
      holding.delete(hash);
      flight.lane.taken = false;
    },
  };
};
