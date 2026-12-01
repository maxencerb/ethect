/**
 * The reader that does not batch: each read is one request, an `eth_call` or,
 * for the state of the chain, the plain method that gives it.
 */
import { Effect, Exit } from "effect";
import { unknown } from "../contract/internal/revert.ts";
import type * as Revert from "../contract/Revert.ts";
import { ask } from "../internal/ask.ts";
import { chainId } from "../internal/chainId.ts";
import { noBlock } from "../internal/noBlock.ts";
import type * as Hex from "../primitives/Hex.ts";
import { getBlockByHash, getBlockByNumber } from "../rpc/namespaces/eth/blocks.ts";
import { blockNumber } from "../rpc/namespaces/eth/client.ts";
import { call } from "../rpc/namespaces/eth/execution.ts";
import { getBalance } from "../rpc/namespaces/eth/state.ts";
import type * as BlockId from "../rpc/shapes/BlockId.ts";
import type { Reader, Request } from "./Reader.ts";

/** A number as a function returns it: one word. */
const word = (value: bigint | number): Hex.Hex => `0x${value.toString(16).padStart(64, "0")}`;

/** What `blockhash` gives for a block the chain does not have. */
const noHash = word(0);

/** The block a read is at: `eth_getBlockByNumber`, or `eth_getBlockByHash` for one named by its hash. */
export const blockAt = (block: BlockId.BlockId) =>
  ask(
    typeof block !== "object"
      ? getBlockByNumber(block, false)
      : "blockHash" in block
        ? getBlockByHash(block.blockHash, false)
        : getBlockByNumber(block.blockNumber, false),
  ).pipe(
    Effect.flatMap((found) =>
      found === null ? Effect.fail(noBlock(block)) : Effect.succeed(found),
    ),
  );

/** The number of the block a read is at. A block named by its number is not asked for. */
const numberAt = (block: BlockId.BlockId) =>
  typeof block === "bigint"
    ? Effect.succeed(block)
    : block === "latest"
      ? ask(blockNumber())
      : Effect.flatMap(blockAt(block), ({ number }) =>
          // a block that is not mined yet has no number
          number === null ? Effect.fail(noBlock(block)) : Effect.succeed(number),
        );

/**
 * The base fee of a block, from its header. A chain without a base fee has no
 * opcode for it: there, the getter reverts.
 */
export const baseFeeOf = ({
  baseFeePerGas,
}: {
  readonly baseFeePerGas?: bigint | undefined;
}): Exit.Exit<Hex.Hex, Revert.Unknown> =>
  baseFeePerGas === undefined ? Exit.fail(unknown("0x")) : Exit.succeed(word(baseFeePerGas));

/**
 * The state of the chain, from the plain method that gives it, as the word a
 * getter of Multicall3 returns for it.
 */
const state = ({ block }: Request, asked: NonNullable<Request["state"]>) => {
  switch (asked._tag) {
    case "blockNumber":
      return Effect.map(numberAt(block), word);
    case "chainId":
      return Effect.map(chainId, word);
    case "balance":
      return Effect.map(ask(getBalance(asked.account, block)), word);
    case "blockHash":
      return Effect.map(
        ask(getBlockByNumber(asked.block, false)),
        (found) => found?.hash ?? noHash,
      );
    case "timestamp":
      return Effect.map(blockAt(block), (found) => word(found.timestamp));
    case "gasLimit":
      return Effect.map(blockAt(block), (found) => word(found.gasLimit));
    case "baseFee":
      return Effect.flatMap(blockAt(block), baseFeeOf);
  }
};

/**
 * `eth_call`. A revert is the failure of the read, with the data the node gave
 * for it. `fee` is what the call offers for its gas, when it has to offer some.
 */
export const execute = (
  { to, data, block, from, gas, stateOverride, blockOverride }: Request,
  fee: { readonly maxFeePerGas?: bigint; readonly maxPriorityFeePerGas?: bigint } = {},
) =>
  ask(
    call(
      { data, ...(to && { to }), ...(from && { from }), ...(gas !== undefined && { gas }), ...fee },
      block,
      // a block override is the fourth param: the third is then sent, with nothing in it
      blockOverride === undefined ? stateOverride : (stateOverride ?? {}),
      blockOverride,
    ),
  ).pipe(
    Effect.catchReason("RpcError", "ExecutionReverted", (reverted) =>
      Effect.fail(unknown(reverted.data ?? "0x")),
    ),
  );

/**
 * One `eth_call` per read. The state of the chain is read with the plain method
 * that gives it, unless the read has an override: only a contract sees one, so
 * that read is the `eth_call` to its getter.
 */
export const direct: Reader = {
  call: (request) =>
    request.state === undefined ||
    request.stateOverride !== undefined ||
    request.blockOverride !== undefined
      ? execute(request)
      : state(request, request.state),
};
