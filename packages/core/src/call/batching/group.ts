/**
 * One group: the reads of one node at one block, answered together.
 *
 * ```text
 * the same call twice           sent once, answered twice
 * the state of the chain        asked inside the call, beside the reads: it is of their block
 * the base fee, on a node that  the node's: the header first, and the group at the hash of
 * cannot be paid inside a call  that block
 * more than the limits          cut in pieces, all at one block
 * a read alone                  the request it would be without batching
 * a value of the chain under    asked of the contract a group asks, in requests of its own
 * an override                   that carry the override
 * ```
 */
import { Effect } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type * as BlockId from "../../rpc/shapes/BlockId.ts";
import type * as Transport from "../../transport/service.ts";
import type { Request } from "../Reader.ts";
import type { Node } from "../stateReads.ts";
import { aggregateOf, refusalAt } from "./aggregate.ts";
import { cut, type Limits } from "./cut.ts";
import type { Id } from "./known.ts";
import type { Memory } from "./memory.ts";
import * as Multicall3 from "./multicall3.ts";
import { onceOf } from "./once.ts";
import type { Outcome } from "./outcome.ts";
import { pieceOf, pinned } from "./piece.ts";

type Outcomes = Effect.Effect<ReadonlyArray<Outcome>, never, Transport.Transport>;

/** Answers requests that are all at one block: an outcome for each, in order. */
export type Group = (requests: ReadonlyArray<Request>) => Outcomes;

/**
 * The group of a node: its aggregator is at `address`, `memory` is what was found of it, and `id`
 * asks the id of its chain, when that is not as the transport gives it.
 */
export const groupOf = (
  address: Address.Address,
  limits: Limits,
  memory: Memory,
  id: Id | undefined,
): Group => {
  const piece = pieceOf(address, memory);

  /** The outcome of each call, in order: in as many requests as the limits say, at one block. */
  const carried = (calls: ReadonlyArray<Request>, block: BlockId.BlockId): Outcomes => {
    const pieces = cut(calls, limits);
    const each = (at: BlockId.BlockId) =>
      Effect.map(
        Effect.forEach(pieces, (requests) => piece(requests, at), { concurrency: "unbounded" }),
        (outcomes) => outcomes.flat(),
      );
    // several requests at a tag whose block changes would read several blocks: its number is fixed
    // first
    return pieces.length > 1 ? pinned(calls, block, each) : each(block);
  };

  const node: Node = {
    memory,
    id,
    aggregate: aggregateOf(address),
    refusalAt: (block) => refusalAt(address, block),
    carried,
  };

  /** A read alone: the request it would be without batching. */
  const alone = (read: Request): Outcomes =>
    read.state !== undefined &&
    (read.stateOverride !== undefined || read.blockOverride !== undefined)
      ? Effect.map(read.state.reads.overridden(node, read), (outcome) => [outcome])
      : piece([read], read.block);

  /** Several reads. One of the state of the chain knows how it is asked beside the others. */
  const together = (reads: ReadonlyArray<Request>, block: BlockId.BlockId): Outcomes => {
    const { state } = reads.find((read) => read.state !== undefined) ?? {};
    return state === undefined ? carried(reads, block) : state.reads.beside(node, reads, block);
  };

  return (requests) => {
    const asked = requests.map((request) => Multicall3.aimedAt(address, request));
    const [first] = asked;
    if (first === undefined) return Effect.succeed([]);
    if (asked.length === 1) return alone(first);
    const { once, placeOf } = onceOf(asked);
    const outcomes = once.length === 1 ? alone(first) : together(once, first.block);
    return once.length === requests.length
      ? outcomes
      : Effect.map(outcomes, (answers) => placeOf.map((place) => answers[place]!));
  };
};
