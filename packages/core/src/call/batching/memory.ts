/**
 * What was found of a node, kept for as long as its transport lives, so that
 * the next group does not ask again.
 */
import type * as BlockId from "../../rpc/shapes/BlockId.ts";

export interface Memory {
  /** The highest block Multicall3 did not answer at. It is placed at every block up to that one. */
  absentUntil: bigint | undefined;
  /** Whether the node takes a state override. Not known until one was sent. */
  overrides: boolean | undefined;
  /**
   * Whether the chain is ArbOS: there a contract sees the number of an L1 block,
   * and ArbSys says the number of its own. Not known until the node was asked.
   */
  arbos: boolean | undefined;
  /**
   * Whether a call that offers a fee sees the true base fee. A node that
   * refuses the override that pays for it does not, nor one that answers the
   * fee it was offered. Not known until the node was asked.
   */
  paid: boolean | undefined;
}

/** A block above every numbered one: the head of the chain, whatever its number. */
const HEAD = 2n ** 256n;

/**
 * What is known of a node nobody asked yet. `since` is what the chain of its transport says
 * of Multicall3: the block it was deployed in, `false` when it is nowhere on the chain, and
 * `undefined` when nothing is known. Before that block it is placed without being asked.
 */
export const make = (since: bigint | false | undefined): Memory => ({
  absentUntil: since === false ? HEAD : since === undefined ? undefined : since - 1n,
  overrides: undefined,
  arbos: undefined,
  paid: undefined,
});

/** How high a block is, where its name says it. A tag is the head, and a hash says nothing. */
const heightOf = (block: BlockId.BlockId): bigint | undefined => {
  if (typeof block === "bigint") return block;
  if (typeof block === "string") return block === "earliest" ? 0n : HEAD;
  return "blockNumber" in block ? block.blockNumber : undefined;
};

/** Whether Multicall3 is asked where it is deployed: at any block above those it did not answer at. */
export const deployedAt = (memory: Memory, block: BlockId.BlockId): boolean =>
  memory.absentUntil === undefined || (heightOf(block) ?? HEAD) > memory.absentUntil;

/** Multicall3 did not answer at `block`: neither will it at a lower one. */
export const missed = (memory: Memory, block: BlockId.BlockId): void => {
  const height = heightOf(block);
  if (height !== undefined && height > (memory.absentUntil ?? -1n)) memory.absentUntil = height;
};
