/**
 * One piece of a group: calls that leave as one `eth_call`, through three tiers.
 *
 * ```text
 * 1. eth_call to Multicall3
 * 2. it answers nothing: the same eth_call, with its code placed by a state override
 * 3. the node refuses overrides: every call alone, as the reader that does not batch
 *    sends it (`direct` in `call/direct.ts`)
 * ```
 *
 * A piece that fails as a whole is halved, once the node ran the smallest call there is at that
 * block: a node that runs none is not asked for less. A piece of one call is that call alone.
 * Every call ends with an outcome of its own: a piece never fails.
 */
import { Effect, Exit } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as Transport from "../../transport/service.ts";
import { direct } from "../direct.ts";
import type { Request } from "../Reader.ts";
import { aggregateOf, refusalAt, unreached } from "./aggregate.ts";
import * as Memory from "./memory.ts";
import * as Multicall3 from "./multicall3.ts";
import type { Outcome } from "./outcome.ts";

type Requests = ReadonlyArray<Request>;
type Outcomes = Effect.Effect<ReadonlyArray<Outcome>, never, Transport.Transport>;

/** Runs calls at a block, in one `eth_call` where the node allows. */
export type Piece = (requests: Requests, block: BlockId.BlockId) => Outcomes;

const NUMBER = { _tag: "blockNumber" } as const;

/**
 * A tag whose block changes, and has a number to be read at again. `"pending"` has none, and it
 * moves all the same: that is `moves` of `call/read.ts`.
 */
const isPinnable = (block: BlockId.BlockId): block is "latest" | "safe" | "finalized" =>
  block === "latest" || block === "safe" || block === "finalized";

/** Every call of a piece failed with the one failure of its request. */
const lost = (requests: Requests, error: Transport.Error): Outcomes =>
  Effect.succeed(requests.map(() => Exit.fail(error)));

/**
 * The block as every later request reads it: the number the node gives a tag
 * whose block changes. `pending` has no number to be read at again, and a block
 * named by its number or its hash is fixed already.
 */
export const pinned = (block: BlockId.BlockId) =>
  isPinnable(block)
    ? direct.call({ to: undefined, data: "0x", block, batch: false, state: NUMBER }).pipe(
        Effect.map((number): BlockId.BlockId => BigInt(number)),
        Effect.orElseSucceed(() => block),
      )
    : Effect.succeed(block);

/** The pieces of one node: its aggregator is at `address`, and `memory` is what was found of it. */
export const pieceOf = (address: Address.Address, memory: Memory.Memory): Piece => {
  const ask = aggregateOf(address);

  /** Tier 3, and the end of every halving: each call as a request of its own. */
  const alone = (requests: Requests, block: BlockId.BlockId): Outcomes => {
    const call = (at: BlockId.BlockId) => (request: Request) =>
      Effect.exit(direct.call({ ...request, block: at }));
    // one call is read at its block as it is
    if (requests.length === 1) return Effect.map(call(block)(requests[0]!), (one) => [one]);
    return Effect.flatMap(pinned(block), (at) =>
      Effect.forEach(requests, call(at), { concurrency: "unbounded" }),
    );
  };

  /** Each half of a piece, at a block the node runs calls at. */
  const halved = (requests: Requests, block: BlockId.BlockId): Outcomes => {
    const middle = Math.ceil(requests.length / 2);
    return Effect.map(
      Effect.forEach(
        [requests.slice(0, middle), requests.slice(middle)],
        (half) => piece(half, block, true),
        { concurrency: "unbounded" },
      ),
      (halves) => halves.flat(),
    );
  };

  /** `less`, asked where the node runs a call at all: else every call has what it says of one. */
  const unlessRefused = (requests: Requests, block: BlockId.BlockId, less: Outcomes): Outcomes =>
    Effect.flatMap(refusalAt(address, block), (refusal) =>
      refusal === undefined ? less : lost(requests, refusal),
    );

  /** A piece that failed as a whole, in halves. `runs`: the node ran a call at this block. */
  const smaller = (requests: Requests, block: BlockId.BlockId, runs: boolean): Outcomes =>
    Effect.flatMap(pinned(block), (at) =>
      runs ? halved(requests, at) : unlessRefused(requests, at, halved(requests, at)),
    );

  /**
   * A piece that failed with the override, on a node not known to take one. The smallest aggregate
   * there is tells a node that refuses overrides from a piece that was too much for it. Only a
   * node that runs calls at this block says so: what it is known for is kept.
   */
  const untold = (requests: Requests, block: BlockId.BlockId): Outcomes =>
    Effect.flatMap(pinned(block), (at) =>
      Effect.matchEffect(ask([Multicall3.probeOf(address, at)], at, true), {
        onFailure: (error) =>
          unreached(error)
            ? lost(requests, error)
            : unlessRefused(
                requests,
                at,
                Effect.suspend(() => {
                  memory.overrides = false;
                  return alone(requests, at);
                }),
              ),
        onSuccess: (outcomes) => {
          memory.overrides = outcomes !== undefined;
          return memory.overrides ? halved(requests, at) : alone(requests, at);
        },
      }),
    );

  /** Tier 2. A node that refuses the override, or does nothing of it, is on tier 3 from then on. */
  const placed = (requests: Requests, block: BlockId.BlockId, runs: boolean): Outcomes =>
    memory.overrides === false
      ? alone(requests, block)
      : Effect.matchEffect(ask(requests, block, true), {
          onFailure: (error) =>
            unreached(error)
              ? lost(requests, error)
              : memory.overrides === undefined
                ? untold(requests, block)
                : smaller(requests, block, runs),
          onSuccess: (outcomes) => {
            memory.overrides = outcomes !== undefined;
            return outcomes === undefined ? alone(requests, block) : Effect.succeed(outcomes);
          },
        });

  /** Tier 1. No answer means no Multicall3 at that block: it is placed there instead. */
  const deployed = (requests: Requests, block: BlockId.BlockId, runs: boolean): Outcomes =>
    Effect.matchEffect(ask(requests, block, false), {
      onFailure: (error) =>
        unreached(error) ? lost(requests, error) : smaller(requests, block, runs),
      onSuccess: (outcomes) => {
        if (outcomes !== undefined) return Effect.succeed(outcomes);
        Memory.missed(memory, block);
        return placed(requests, block, runs);
      },
    });

  const piece = (requests: Requests, block: BlockId.BlockId, runs: boolean): Outcomes =>
    Effect.suspend(() => {
      if (requests.length === 1) return alone(requests, block);
      return (Memory.deployedAt(memory, block) ? deployed : placed)(requests, block, runs);
    });

  return (requests, block) => piece(requests, block, false);
};
