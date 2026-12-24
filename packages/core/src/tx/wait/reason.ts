/**
 * Why a mined transaction reverted. A receipt says that it did, and not why: the transaction is
 * run again, on the state of the block before its own, as a transaction of its own block.
 *
 * ```text
 * eth_getTransactionByHash(hash)                           what was sent          ┐ sent together
 * eth_getBlockByHash(blockHash)                            what its block says    ┘
 * eth_call({ from, to, data, value, gas, gasPrice, … }, block - 1, {}, { number, time, … })
 *   it reverts          → the revert data                                    declared.ts reads it
 *   it passes           → TxUnexplained "passes"
 *   it fails, all its gas used, as the receipt says → a revert with no data, and what the node said
 *   anything else       → asked again as it was before nodes took fields of a block:
 * eth_call({ from, to, data, value, gas }, block - 1)
 *   it reverts          → the revert data
 *   anything else       → TxUnexplained "unanswered"
 * ```
 *
 * A transaction that does not say what it carries, of a type this library does not know, cannot
 * be run again: `"unanswered"` too.
 */
import { Effect } from "effect";
import type { RpcError } from "../../errors/RpcError.ts";
import { ask } from "../../internal/ask.ts";
import { refused } from "../../internal/unserved.ts";
import { getBlockByHash } from "../../rpc/namespaces/eth/blocks.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Block from "../../rpc/shapes/chain/Block.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type * as Transaction from "../../rpc/shapes/chain/Transaction.ts";
import type * as BlockOverride from "../../rpc/shapes/execution/BlockOverride.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import type { Transport } from "../../transport/service.ts";
import * as Declared from "../declared.ts";
import { type TxReverted, TxUnexplained } from "../errors.ts";
import { type Carried, carriedBy } from "./carried.ts";

/** What running a transaction again says of its revert: its data, or why there is none. */
type Said = Pick<Declared.Known, "data" | "unexplained" | "cause">;

const passes = (): Said => ({ unexplained: new TxUnexplained({ replay: "passes" }) });

const unanswered = (cause?: RpcError): Said => ({
  unexplained: new TxUnexplained({ replay: "unanswered" }),
  ...(cause && { cause }),
});

/**
 * The fields of a block that a contract reads. A chain with a difficulty has no randomness, and
 * its header may name another recipient than its contracts see: both are left to the node.
 */
const fieldsOf = (block: Block.Block): BlockOverride.BlockOverride => ({
  ...(block.number !== null && { number: block.number }),
  time: block.timestamp,
  gasLimit: block.gasLimit,
  ...(block.baseFeePerGas != null && { baseFeePerGas: block.baseFeePerGas }),
  ...(block.difficulty === 0n && {
    ...(block.miner !== null && { feeRecipient: block.miner }),
    ...(block.mixHash != null && { prevRandao: block.mixHash }),
  }),
});

/** What a transaction asks for, as a call that pays nothing. */
const requestOf = (
  { from, gas }: Transaction.Transaction,
  { to, input, value }: Carried,
): TransactionRequest.TransactionRequest => ({
  from,
  data: input,
  value,
  ...(gas != null && { gas }),
  ...(to !== null && { to }),
});

/**
 * What a transaction had besides: the price it paid, without which a node runs a call with a base
 * fee of 0, and its lists. Its authorizations set the code its own calls run.
 */
const besides = (
  sent: Transaction.Transaction,
  { effectiveGasPrice }: Receipt.Receipt,
): TransactionRequest.TransactionRequest => ({
  ...(effectiveGasPrice && { gasPrice: effectiveGasPrice }),
  ...("accessList" in sent && sent.accessList.length > 0 && { accessList: sent.accessList }),
  ...("authorizationList" in sent && { authorizationList: sent.authorizationList }),
});

/** Runs a request, and says what its revert says. Any other failure is a failure. */
const runs = (...params: Parameters<typeof call>) =>
  ask(call(...params)).pipe(
    Effect.map(passes),
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data = "0x" }) =>
      Effect.succeed<Said>({ data }),
    ),
  );

/** Runs a reverted transaction again, on the state of the block before its own. */
const ranAgain = Effect.fnUntraced(function* (receipt: Receipt.Receipt) {
  const [sent, block] = yield* Effect.all(
    [
      ask(getTransactionByHash(receipt.transactionHash)),
      // a block that cannot be read leaves its fields to the node
      Effect.orElseSucceed(ask(getBlockByHash(receipt.blockHash, false)), () => null),
    ],
    { concurrency: "unbounded" },
  );
  const carried = sent === null ? undefined : carriedBy(sent);
  if (sent === null || carried === undefined) return unanswered();
  const request = requestOf(sent, carried);
  const parent = receipt.blockNumber - 1n;
  // All its gas used, it did not revert, it failed: out of gas, or an invalid opcode. No data then.
  const failed = sent.gas === receipt.gasUsed;

  const inTheNodesBlock = (cause?: RpcError) =>
    runs(request, parent).pipe(
      // passing in a block that is not its own says nothing of what it did in its own
      Effect.map((said) =>
        said.data !== undefined ? said : failed ? { data: "0x" as const } : unanswered(cause),
      ),
      Effect.catchTag("RpcError", (said) =>
        Effect.succeed(failed ? { data: "0x" as const, cause: said } : unanswered(said)),
      ),
    );

  if (block === null) return yield* inTheNodesBlock();
  return yield* runs({ ...request, ...besides(sent, receipt) }, parent, {}, fieldsOf(block)).pipe(
    Effect.catchTag("RpcError", (cause) =>
      failed && !refused(cause)
        ? Effect.succeed<Said>({ data: "0x", cause })
        : inTheNodesBlock(cause),
    ),
  );
});

/**
 * Why a transaction reverted, as far as a node can say. It never fails: the receipt has said what
 * matters, and a node that does not answer leaves the reason unexplained.
 */
const whyOf = (receipt: Receipt.Receipt): Effect.Effect<Said, never, Transport> =>
  Effect.catch(ranAgain(receipt), () => Effect.succeed(unanswered()));

/**
 * The receipts when every transaction succeeded. One that reverted is a failure, with why: a
 * receipt that is given is always of a transaction that succeeded. `callOf` says which call a
 * transaction was, by its place among them, when that is known.
 */
export const succeeded: (
  receipts: ReadonlyArray<Receipt.Receipt>,
  source: Declared.Source,
  callOf: (transaction: number) => number | undefined,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport> =
  Effect.fnUntraced(function* (receipts, source, callOf) {
    const index = receipts.findIndex((receipt) => receipt.status === "reverted");
    const reverted = receipts[index];
    if (reverted === undefined) return receipts;
    const known = { call: callOf(index), ...(yield* whyOf(reverted)) };
    return yield* Declared.reverted(known, source, receipts);
  });
