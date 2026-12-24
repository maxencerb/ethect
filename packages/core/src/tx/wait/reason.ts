/**
 * Why a mined transaction reverted. A receipt says that it did, and not why: the transaction is
 * run again, where it can be.
 *
 * ```text
 * eth_getTransactionByHash(hash)                           what was sent
 * eth_call({ from, to, data, value, gas }, block - 1)      run again, on the block before its own
 *   it reverts with data    the reason, read with the errors given (`why.ts`)
 *   it fails with none      eth_call once more with no `gas`. It passes: it ran out of gas. It
 *                           fails with none too: an error that knows of such a revert is asked
 *   it passes               that block had another state. It ran out of gas when the receipt says
 *                           that it used all it was given, but on a chain that charges for the
 *                           limit (Monad), where every receipt says so. If not, an error that
 *                           knows of a revert with no data looks in its own block: a contract
 *                           deployed there since, `Deploy.AlreadyDeployed`
 * ```
 *
 * A transaction that does not say what it carries, of a type this library does not know, cannot
 * be run again: it is a revert with no data.
 */
import { Effect } from "effect";
import * as Err from "../../contract/Err.ts";
import { ask } from "../../internal/ask.ts";
import { chainOf } from "../../internal/chain.ts";
import { chargesLimit } from "../../internal/chargesLimit.ts";
import type { Constructors } from "../../internal/calls.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import * as Transport from "../../transport/service.ts";
import type { Error } from "../../transport/service.ts";
import * as Declared from "../declared.ts";
import type { TxReverted } from "../errors.ts";
import { why } from "../why.ts";
import { type Carried, carriedBy } from "./carried.ts";

/** A revert nothing is known of. */
const unknown = (): Declared.Why => ({ reason: Err.decode([], "0x") });

/** What a node has of a transaction. */
type Sent = NonNullable<(typeof getTransactionByHash)["result"]["Type"]>;

/**
 * Runs a transaction again on the block before its own, with `gas`, or with all a node gives when
 * there is none: its revert data, `"0x"` when it failed with none, and `undefined` when it passed.
 */
const ranAgain = (
  from: Address.Address,
  { to, input, value }: Carried,
  block: bigint,
  gas?: bigint,
): Effect.Effect<Hex.Hex | undefined, Error, Transport.Transport> =>
  ask(
    call(
      { from, data: input, value, ...(gas !== undefined && { gas }), ...(to !== null && { to }) },
      block,
    ),
  ).pipe(
    Effect.as(undefined),
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) => Effect.succeed(data ?? "0x")),
    // "out of gas", an invalid opcode, or a state the node no longer has
    Effect.catchTag("RpcError", () => Effect.succeed("0x" as const)),
  );

/** Whether a transaction that passes when it is run again used all the gas it was given. */
const usedAll = Effect.fnUntraced(function* (sent: Sent, { gasUsed }: Receipt.Receipt) {
  if (sent.gas === undefined || gasUsed < sent.gas) return false;
  const chain = "chainId" in sent ? sent.chainId : undefined;
  return !chargesLimit(chainOf(yield* Transport.Transport)?.id ?? chain);
});

/** A transaction that was run again, and why that run reverts. */
const explained = Effect.fnUntraced(function* (receipt: Receipt.Receipt, errors: Constructors) {
  const sent = yield* ask(getTransactionByHash(receipt.transactionHash));
  const carried = sent === null ? undefined : carriedBy(sent);
  if (sent === null || carried === undefined) return unknown();
  const { from, gas } = sent;
  const block = receipt.blockNumber - 1n;
  const hidden = {
    from,
    call: { to: carried.to ?? undefined, data: carried.input, value: carried.value },
    before: [],
    block,
    stateOverride: undefined,
  };
  const data = yield* ranAgain(from, carried, block, gas);
  if (data === undefined) {
    return (yield* usedAll(sent, receipt))
      ? { ...unknown(), outOfGas: true as const }
      : yield* why(errors, "0x", { ...hidden, mined: receipt.blockNumber });
  }
  if (data !== "0x" || gas === undefined) return yield* why(errors, data, hidden);
  const freely = yield* ranAgain(from, carried, block);
  return freely === undefined
    ? { ...unknown(), outOfGas: true as const }
    : yield* why(errors, freely, hidden);
});

/**
 * Why a transaction reverted, as far as the node can tell. It never fails: a node that does not
 * answer leaves the reason unknown, and the receipt has said what matters.
 */
const reasonOf = (
  receipt: Receipt.Receipt,
  errors: Constructors,
): Effect.Effect<Declared.Why, never, Transport.Transport> =>
  Effect.catch(explained(receipt, errors), () => Effect.succeed(unknown()));

/**
 * The receipts when every transaction succeeded. One that reverted is a failure, with why: a
 * receipt that is given is always of a transaction that succeeded. `callOf` says which call a
 * transaction was, by its place among them, and whether it was alone, when that is known.
 */
export const succeeded: (
  receipts: ReadonlyArray<Receipt.Receipt>,
  source: Declared.Source,
  callOf: (transaction: number) => Omit<Declared.Known, "data">,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport.Transport> =
  Effect.fnUntraced(function* (receipts, source, callOf) {
    const index = receipts.findIndex((receipt) => receipt.status === "reverted");
    const reverted = receipts[index];
    if (reverted === undefined) return receipts;
    const known = callOf(index);
    const said = yield* reasonOf(reverted, Declared.errorsOf(known, source));
    return yield* Declared.reverted(known, source, receipts, said);
  });
