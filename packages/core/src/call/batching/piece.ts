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
 * A piece that fails as a whole is halved, but where the node runs no call at that block: it says
 * the same of the piece, of the smallest call there is, and of one read alone. A piece of one call
 * is that call alone. Every call ends with an outcome of its own: a piece never fails.
 */
import { Effect, Exit } from "effect";
import { numberOf } from "../../internal/blockAt.ts";
import { hereNow } from "../../internal/onChain.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import { isTransient, refusesAll } from "../../transport/failures.ts";
import { isMismatch } from "../../transport/mismatch.ts";
import type * as Transport from "../../transport/service.ts";
import { Staying } from "../../transport/staying.ts";
import { direct } from "../direct.ts";
import type { Request } from "../Reader.ts";
import { aggregateOf, type Failure, refusalAt, unreached } from "./aggregate.ts";
import * as Memory from "./memory.ts";
import * as Multicall3 from "./multicall3.ts";
import type { Outcome } from "./outcome.ts";

type Requests = ReadonlyArray<Request>;
type Outcomes = Effect.Effect<ReadonlyArray<Outcome>, never, Transport.Transport>;

/** Runs calls at a block, in one `eth_call` where the node allows. */
export type Piece = (requests: Requests, block: BlockId.BlockId) => Outcomes;

/**
 * A tag whose block changes, and has a number to be read at again. `"pending"` has none, and it
 * moves all the same: that is `moves` of `call/read.ts`.
 */
const isPinnable = (block: BlockId.BlockId): block is "latest" | "safe" | "finalized" =>
  block === "latest" || block === "safe" || block === "finalized";

/**
 * Whether two refusals say the same. A word with a digit in it is left out: it is a number, a hash
 * or the id of that one request.
 */
const alike = (one: Failure, other: Failure) => {
  // word by word: a pattern for a word with a digit is tried anew at each of its characters
  const said = ({ message }: Failure) =>
    message
      .split(/\s+/)
      .filter((word) => !/\d/.test(word))
      .join(" ");
  return said(one) === said(other);
};

/**
 * What a node is known to run at a block where a piece failed: any small call, the reads and not
 * the aggregator's own call, or nothing that can be told.
 */
type Runs = "any" | "reads" | "untold";

/** Every call of a piece failed with the one failure of its request. */
const lost = (requests: Requests, error: Transport.Error): Outcomes =>
  Effect.succeed(requests.map(() => Exit.fail(error)));

/** Whether nothing came back, after every try. A node that refuses one method does answer. */
const unanswered = (error: Transport.Error): boolean =>
  unreached(error) && (!refusesAll(error) || isTransient(error));

/**
 * What `read` gives at the block as every later request reads it: the number the node gives a tag
 * whose block changes. `pending` has no number to be read at again, and a block named by its number
 * or its hash is fixed already.
 *
 * A node that does not give the number is read at the tag. One that gave no answer at all is not
 * asked again: every call would wait for it as long as was just waited.
 *
 * So is the chain, over a wallet given for no chain: one that its user moves between two requests
 * would answer some of the calls for the next one.
 */
export const pinned = (
  requests: Requests,
  block: BlockId.BlockId,
  read: (at: BlockId.BlockId) => Outcomes,
): Outcomes =>
  Effect.matchEffect(hereNow, {
    onFailure: (error) => lost(requests, error),
    onSuccess: (chain) =>
      Effect.provideService(
        isPinnable(block)
          ? Effect.matchEffect(numberOf(block), {
              onFailure: (error) =>
                unanswered(error) || isMismatch(error) ? lost(requests, error) : read(block),
              onSuccess: read,
            })
          : read(block),
        Staying,
        chain,
      ),
  });

/** The pieces of one node: its aggregator is at `address`, and `memory` is what was found of it. */
export const pieceOf = (address: Address.Address, memory: Memory.Memory): Piece => {
  const ask = aggregateOf(address);

  /** Tier 3, and the end of every halving: each call as a request of its own. */
  const alone = (requests: Requests, block: BlockId.BlockId): Outcomes => {
    const call = (at: BlockId.BlockId) => (request: Request) =>
      Effect.exit(direct.call({ ...request, block: at }));
    // one call is read at its block as it is
    if (requests.length === 1) return Effect.map(call(block)(requests[0]!), (one) => [one]);
    return pinned(requests, block, (at) =>
      Effect.forEach(requests, call(at), { concurrency: "unbounded" }),
    );
  };

  /** Each half of a piece. `runs`: whether the node runs smaller calls at that block. */
  const halved = (requests: Requests, block: BlockId.BlockId, runs: boolean): Outcomes => {
    const middle = Math.ceil(requests.length / 2);
    return Effect.map(
      Effect.forEach(
        [requests.slice(0, middle), requests.slice(middle)],
        (half) => piece(half, block, runs),
        { concurrency: "unbounded" },
      ),
      (halves) => halves.flat(),
    );
  };

  /**
   * `less`, asked after a piece failed with `error`, but where the node runs nothing at that block:
   * then every call has what it says of one. One refusal is no proof. A key may read contracts and
   * not the aggregator, and a node of several may be a block late: the smallest call has to be
   * refused as the piece was, and then a read alone as that call was.
   */
  const unlessRefused = (
    requests: Requests,
    block: BlockId.BlockId,
    error: Failure | undefined,
    less: (runs: Runs) => Outcomes,
  ): Outcomes =>
    Effect.flatMap(refusalAt(address, block), (refusal) => {
      if (refusal === undefined) return less("any");
      if (unreached(refusal)) return lost(requests, refusal);
      if (error !== undefined && !alike(error, refusal)) return less("untold");
      // a value of the chain has a method of its own, which such a node may answer
      const read = requests.find(({ state }) => state === undefined) ?? requests[0]!;
      return Effect.matchEffect(direct.call({ ...read, block }), {
        onSuccess: () => less("reads"),
        onFailure: (refused) => {
          if (refused._tag === "RevertUnknown") return less("reads");
          return unreached(refused) || alike(refusal, refused)
            ? lost(requests, refused)
            : less("untold");
        },
      });
    });

  /** A piece that failed as a whole, in halves. `runs`: the node runs smaller calls there. */
  const smaller = (
    requests: Requests,
    block: BlockId.BlockId,
    error: Failure,
    runs: boolean,
  ): Outcomes =>
    pinned(requests, block, (at) =>
      runs
        ? halved(requests, at, true)
        : unlessRefused(requests, at, error, (found) => halved(requests, at, found !== "untold")),
    );

  /**
   * A piece that failed with the override, on a node not known to take one. The smallest aggregate
   * there is tells a node that refuses overrides from a piece that was too much for it. Only a
   * node that runs calls at this block says so: what it is known for is kept.
   */
  const untold = (requests: Requests, block: BlockId.BlockId): Outcomes =>
    pinned(requests, block, (at) =>
      Effect.matchEffect(ask([Multicall3.probeOf(address, at)], at, true), {
        onFailure: (error) =>
          unreached(error)
            ? lost(requests, error)
            : // the piece may have failed for the override: it says nothing of the block
              unlessRefused(requests, at, undefined, (runs) => {
                if (runs === "any") memory.overrides = false;
                return alone(requests, at);
              }),
        onSuccess: (outcomes) => {
          memory.overrides = outcomes !== undefined;
          return memory.overrides ? halved(requests, at, true) : alone(requests, at);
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
                : smaller(requests, block, error, runs),
          onSuccess: (outcomes) => {
            memory.overrides = outcomes !== undefined;
            return outcomes === undefined ? alone(requests, block) : Effect.succeed(outcomes);
          },
        });

  /** Tier 1. No answer means no Multicall3 at that block: it is placed there instead. */
  const deployed = (requests: Requests, block: BlockId.BlockId, runs: boolean): Outcomes =>
    Effect.matchEffect(ask(requests, block, false), {
      onFailure: (error) =>
        unreached(error) ? lost(requests, error) : smaller(requests, block, error, runs),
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
