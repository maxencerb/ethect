/**
 * How deep in the chain a receipt is, against what was asked.
 *
 * ```text
 * a number n            head - block + 1 >= n. 1, the default: a receipt is a block, nothing is asked
 * "safe", "finalized"   that block reached it: eth_getBlockByNumber(tag)
 * ```
 */
import { Effect } from "effect";
import type * as Block from "../../chain/Block.ts";
import { ask } from "../../internal/ask.ts";
import { getBlockByNumber } from "../../rpc/namespaces/eth/blocks.ts";
import { blockNumber } from "../../rpc/namespaces/eth/client.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { TxUnsupported } from "../errors.ts";
import type { WaitOptions } from "../Tx.ts";
import { once } from "./shared.ts";

export type Confirmations = WaitOptions["confirmations"];

/**
 * Refuses a depth that is none. Zero, or what no number was read from, would be deep enough at any
 * block.
 */
export const checkedDepth = (
  confirmations: Confirmations = 1,
): Effect.Effect<void, TxUnsupported> =>
  typeof confirmations === "string" || (Number.isInteger(confirmations) && confirmations >= 1)
    ? Effect.void
    : Effect.fail(
        new TxUnsupported({
          reason: { _tag: "Confirmations" },
          message: `confirmations is ${confirmations}, and is a number of blocks: 1 or more, "safe" or "finalized"`,
        }),
      );

/**
 * How far the chain is, for the depth asked: the number of its latest block, or of the block
 * of the tag. Nothing when one block is deep enough, which a receipt says by being there.
 *
 * With a head, the head says it, and the block of a tag is asked for once per head by every
 * wait of the transport. With none, it is one request: `eth_blockNumber`, or the block of the tag.
 */
export const reachOf = (
  confirmations: Confirmations = 1,
  head?: Block.Head,
): Effect.Effect<bigint | undefined, Error, Transport> => {
  if (typeof confirmations === "number") {
    if (confirmations === 1) return Effect.succeed(undefined);
    return head === undefined ? ask(blockNumber()) : Effect.succeed(head.number);
  }
  const tagged = ask(getBlockByNumber(confirmations, false));
  return Effect.map(
    head === undefined ? tagged : once(head, `block:${confirmations}`, tagged),
    (block) => block?.number ?? undefined,
  );
};

/**
 * Whether a receipt is as deep as asked, the chain being as far as `reach`. A number counts
 * blocks, the one of the receipt included: one is any block at all. A tag is deep enough once
 * its block is the receipt's, or past it.
 */
export const isDeep = (
  confirmations: Confirmations = 1,
  receipt: Receipt.Receipt,
  reach: bigint | undefined,
): boolean => {
  if (typeof confirmations !== "number") return reach !== undefined && reach >= receipt.blockNumber;
  if (confirmations === 1) return true;
  return reach !== undefined && Number(reach - receipt.blockNumber) + 1 >= confirmations;
};

export type Depth = (
  receipt: Receipt.Receipt,
  head: Block.Head,
) => Effect.Effect<boolean, Error, Transport>;

/** Whether a receipt is as deep as asked, at a head. */
export const deepEnough =
  (confirmations: Confirmations): Depth =>
  (receipt, head) =>
    Effect.map(reachOf(confirmations, head), (reach) => isDeep(confirmations, receipt, reach));
