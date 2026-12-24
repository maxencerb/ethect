/**
 * Why a mined transaction reverted. A receipt says that it did, and not why: the transaction is
 * run again, where it can be.
 *
 * ```text
 * eth_getTransactionByHash(hash)                           what was sent
 * eth_call({ from, to, data, value, gas }, block - 1)      run again, on the block before its own
 *   it reverts with data    the reason, read with the errors given
 *   it fails with none      eth_call once more with no `gas`. It passes: it ran out of gas
 *   it passes               that block had another state: it ran out of gas when the receipt says
 *                           that it used all it was given, but on a chain that charges for the
 *                           limit (Monad), where every receipt says so
 * ```
 */
import { Effect } from "effect";
import * as Err from "../../contract/Err.ts";
import { ask } from "../../internal/ask.ts";
import { chainOf } from "../../internal/chain.ts";
import { chargesLimit } from "../../internal/chargesLimit.ts";
import type { Constructors } from "../../internal/calls.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import * as Transport from "../../transport/service.ts";
import type { Error } from "../../transport/service.ts";
import { TxReverted } from "../errors.ts";

/** A revert nothing is known of. */
const unknown = () => Err.decode([], "0x");

/** What a node has of a transaction. */
type Sent = NonNullable<(typeof getTransactionByHash)["result"]["Type"]>;

/**
 * Runs a transaction again on the block before its own, with `gas`, or with all a node gives when
 * there is none: its revert data, `"0x"` when it failed with none, and `undefined` when it passed.
 */
const ranAgain = (
  { from, to, input, value }: Sent,
  { blockNumber }: Receipt.Receipt,
  gas?: bigint,
): Effect.Effect<Hex.Hex | undefined, Error, Transport.Transport> =>
  ask(
    call(
      { from, data: input, value, ...(gas !== undefined && { gas }), ...(to !== null && { to }) },
      blockNumber - 1n,
    ),
  ).pipe(
    Effect.as(undefined),
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) => Effect.succeed(data ?? "0x")),
    // "out of gas", an invalid opcode, or a state the node no longer has
    Effect.catchTag("RpcError", () => Effect.succeed("0x" as const)),
  );

/** Whether a transaction that passes when it is run again used all the gas it was given. */
const usedAll = Effect.fnUntraced(function* (sent: Sent, { gasUsed }: Receipt.Receipt) {
  const chain = chainOf(yield* Transport.Transport)?.id ?? ("chainId" in sent && sent.chainId);
  return gasUsed >= sent.gas && !chargesLimit(chain || undefined);
});

const why = Effect.fnUntraced(function* (receipt: Receipt.Receipt, errors: Constructors) {
  const sent = yield* ask(getTransactionByHash(receipt.transactionHash));
  if (sent === null) return { reason: unknown() };
  const data = yield* ranAgain(sent, receipt, sent.gas);
  if (data !== undefined && data !== "0x") return { reason: Err.decode(errors, data) };
  const freely = data === undefined ? undefined : yield* ranAgain(sent, receipt);
  const outOfGas = data === undefined ? yield* usedAll(sent, receipt) : freely === undefined;
  return { reason: Err.decode(errors, freely ?? "0x"), ...(outOfGas && { outOfGas }) };
});

/**
 * Why a transaction reverted, as far as the node can tell. It never fails: a node that does not
 * answer leaves the reason unknown, and the receipt has said what matters.
 */
const whyOf = (receipt: Receipt.Receipt, errors: Constructors) =>
  Effect.catch(why(receipt, errors), () => Effect.succeed({ reason: unknown() }));

/**
 * The receipts when every transaction succeeded. One that reverted is a failure, with why: a
 * receipt that is given is always of a transaction that succeeded. Which call it was is said
 * when the transactions are one per call, in order.
 */
export const succeeded: (
  receipts: ReadonlyArray<Receipt.Receipt>,
  errors: Constructors,
  perCall: boolean,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport.Transport> =
  Effect.fnUntraced(function* (receipts, errors, perCall) {
    const call = receipts.findIndex((receipt) => receipt.status === "reverted");
    const reverted = receipts[call];
    if (reverted === undefined) return receipts;
    const found = yield* whyOf(reverted, errors);
    return yield* new TxReverted({ ...found, receipts, ...(perCall && { call }) });
  });
