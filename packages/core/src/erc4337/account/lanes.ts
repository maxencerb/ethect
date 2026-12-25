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
 *   nobody used its nonce      the lane goes on with another key: the bundler may still hold it
 *   a reorganization undid it  the same, once a send sees that the chain does not have it
 * ```
 *
 * The first nonce of a key writes a slot of the entry point that was empty, which costs 17,100
 * gas more than the next ones: keys are used again rather than drawn at random.
 */
import { Effect } from "effect";
import type { AbiError } from "../../errors/AbiError.ts";
import { ask } from "../../internal/ask.ts";
import * as Bounded from "../../internal/bounded.ts";
import type * as Hash from "../../primitives/Hash.ts";
import { blockNumber } from "../../rpc/namespaces/eth/client.ts";
import type { Error, Transport } from "../../transport/service.ts";
import type { Given } from "../operation/fate.ts";
import { nonceOf } from "../operation/reads.ts";
import type { SmartAccount } from "../SmartAccount.ts";

export interface Lane {
  key: bigint;
  taken: boolean;
  /** The nonce after the last one that was used here: a node may be a block behind. */
  next: bigint;
  /** The block that used that last one, once somebody saw it. */
  usedAt?: bigint | undefined;
}

/** An operation this program sent: what the chain is asked about it. */
export interface Flight extends Pick<Given, "deploys"> {
  readonly nonce: bigint;
  readonly lane: Lane;
  /** Where the next look for it starts: the block it was given at, then the last one looked at. */
  since: bigint;
}

type Asked<A> = Effect.Effect<A, AbiError | Error, Transport>;

export interface Lanes {
  /**
   * Runs `use` on a free lane, other than `passing`. The lane is free again if it fails, unless an
   * operation left on it: one whose send was interrupted.
   */
  readonly on: <A, E, R>(
    use: (lane: Lane) => Effect.Effect<A, E, R>,
    passing?: Lane,
  ) => Effect.Effect<A, E | AbiError | Error, R | Transport>;
  /** The nonce of the next operation of a lane. */
  readonly nonce: (lane: Lane) => Asked<bigint>;
  /** The nonce of a lane was refused: what was known of it is forgotten, and the chain is read. */
  readonly refused: (lane: Lane) => void;
  /** The same for all of them: the blocks that used their nonces are gone. */
  readonly forget: () => void;
  readonly sent: (hash: Hash.Hash, flight: Flight) => void;
  readonly flight: (hash: Hash.Hash) => Flight | undefined;
  /**
   * It is over: its lane is free. `usedAt` is the block that used its nonce. When none did, the
   * bundler may still hold it, and takes no other with that nonce: the lane goes on with another
   * key. It may have been said to be in a block before: a reorganization undid that.
   */
  readonly settled: (hash: Hash.Hash, usedAt?: bigint) => void;
}

/** How many of the operations that are over are kept, for who asks about one of them again. */
const REMEMBERED = 1_024;

export const make = (account: SmartAccount, first: bigint): Lanes => {
  const { address, entryPoint, nonceKey = (lane: bigint) => lane } = account;
  const lanes: Array<Lane> = [];
  let keys = first;
  const newKey = () => nonceKey(keys++);
  const renew = (lane: Lane) =>
    Object.assign(lane, { key: newKey(), next: 0n, usedAt: undefined } satisfies Partial<Lane>);
  // The operations whose end nobody has seen, and among them those that still have their lane.
  const flights = new Map<Hash.Hash, Flight>();
  const holding = new Map<Hash.Hash, Flight>();
  const over = Bounded.make<Hash.Hash, Flight>(REMEMBERED);
  const find = (hash: Hash.Hash) => flights.get(hash) ?? Bounded.get(over, hash);

  /** The nonce the chain expects next on a lane: an operation that has a lower one is over. */
  const expected = ({ key }: Lane): Asked<bigint> => nonceOf(entryPoint, address, key);

  /**
   * Whether a reorganization undid the last operation of a lane: a block as high as the one that
   * used its nonce does not have it used. A node that is behind that one says nothing.
   */
  const isUndone = Effect.fnUntraced(function* ({ key, next, usedAt }: Lane) {
    if (usedAt === undefined) return false;
    const at = yield* ask(blockNumber());
    if (at < usedAt) return false;
    // another machine of the node may not have that block yet: it refuses it, or reads nothing
    const behind = () => Effect.succeed(next);
    const read = yield* Effect.catchTags(nonceOf(entryPoint, address, key, at), {
      RpcError: behind,
      AbiError: behind,
    });
    return read < next;
  });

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
    const lane = { key: newKey(), taken: true, next: 0n };
    lanes.push(lane);
    return lane;
  });

  return {
    nonce: Effect.fnUntraced(function* (lane) {
      const { key } = lane;
      const read = yield* expected(lane);
      const goesOn = read >= lane.next || !(yield* isUndone(lane));
      // somebody who looked at its last operation may have given it another key meanwhile
      if (lane.key === key) {
        if (goesOn) return read > lane.next ? read : lane.next;
        // the next one of that key may never run: it waits for one that nobody may send again
        renew(lane);
      }
      return yield* expected(lane);
    }),
    on: (use, passing) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.flatMap(take(passing, restore), (lane) =>
          Effect.onError(restore(use(lane)), () =>
            Effect.sync(() => {
              if (![...holding.values()].some((flight) => flight.lane === lane)) lane.taken = false;
            }),
          ),
        ),
      ),
    refused: (lane) => {
      lane.next = 0n;
    },
    forget: () => {
      for (const lane of lanes) lane.next = 0n;
    },
    sent: (hash, flight) => {
      const { lane, nonce } = flight;
      Object.assign(lane, {
        key: nonce >> 64n,
        next: nonce + 1n,
        usedAt: undefined,
      } satisfies Partial<Lane>);
      flights.set(hash, flight);
      holding.set(hash, flight);
    },
    flight: find,
    settled: (hash, usedAt) => {
      const flight = find(hash);
      if (flight === undefined) return;
      const { lane, nonce } = flight;
      // each look says it again: the lane may have another key by now, or a later operation
      if (lane.key === nonce >> 64n) {
        if (usedAt === undefined) renew(lane);
        else if (lane.next === nonce + 1n) lane.usedAt = usedAt;
      }
      flights.delete(hash);
      Bounded.set(over, hash, flight);
      // another operation may have its lane by now
      if (holding.delete(hash)) lane.taken = false;
    },
  };
};
