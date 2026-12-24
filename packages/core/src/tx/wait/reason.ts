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
 * be run again: it is a revert with no data. One that carried authorizations (EIP-7702) is run with
 * them, and with the nonce its sender had: without the code they give, the call does something else.
 */
import { Effect } from "effect";
import * as Err from "../../contract/Err.ts";
import { type Opened, opened } from "../../delegation/batch.ts";
import { ask } from "../../internal/ask.ts";
import { chainOf } from "../../internal/chain.ts";
import { chargesLimit } from "../../internal/chargesLimit.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hex from "../../primitives/Hex.ts";
import { call } from "../../rpc/namespaces/eth/execution.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Authorization from "../../rpc/shapes/chain/Authorization.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import * as Transport from "../../transport/service.ts";
import type { Error } from "../../transport/service.ts";
import * as Declared from "../declared.ts";
import type { TxReverted } from "../errors.ts";
import { why } from "../why.ts";
import type { Carried } from "../../internal/content.ts";
import { carriedBy } from "./known.ts";

/** A revert nothing is known of. */
const unknown = (): Declared.Why => ({ reason: Err.decode([], "0x") });

/** What a node has of a transaction. */
type Sent = NonNullable<(typeof getTransactionByHash)["result"]["Type"]>;

/** A transaction as it is run again, on the block before its own. */
interface Again {
  readonly from: Address.Address;
  readonly carried: Carried;
  readonly block: bigint;
  /** Its authorizations. Each is good at one nonce: its sender has the one it had. */
  readonly delegating:
    | { readonly list: Authorization.List; readonly nonce: number | undefined }
    | undefined;
}

/**
 * Runs a transaction again, with `gas`, or with all a node gives when there is none: its revert
 * data, `"0x"` when it failed with none, and `undefined` when it passed.
 */
const ranAgain = (
  { from, carried: { to, data, value }, block, delegating }: Again,
  gas?: bigint,
): Effect.Effect<Hex.Hex | undefined, Error, Transport.Transport> => {
  const request = {
    from,
    ...(to !== undefined && { to }),
    data,
    value,
    ...(gas !== undefined && { gas }),
    ...(delegating && { authorizationList: delegating.list }),
  };
  return ask(
    delegating?.nonce === undefined
      ? call(request, block)
      : call(request, block, { [from]: { nonce: delegating.nonce } }),
  ).pipe(
    Effect.as(undefined),
    Effect.catchReason("RpcError", "ExecutionReverted", ({ data }) => Effect.succeed(data ?? "0x")),
    // "out of gas", an invalid opcode, or a state the node no longer has
    Effect.catchTag("RpcError", () => Effect.succeed("0x" as const)),
  );
};

/** Whether a transaction that passes when it is run again used all the gas it was given. */
const usedAll = Effect.fnUntraced(function* (sent: Sent, { gasUsed }: Receipt.Receipt) {
  if (sent.gas === undefined || gasUsed < sent.gas) return false;
  const chain = "chainId" in sent ? sent.chainId : undefined;
  return !chargesLimit(chainOf(yield* Transport.Transport)?.id ?? chain);
});

/** Which call reverted, as far as it is known, and why. */
interface Found {
  readonly known: Omit<Declared.Known, "data">;
  readonly why: Declared.Why;
}

/**
 * A transaction that was run again, and why that run reverts.
 *
 * That of calls an account ran as one (`atomic`) is opened: it says which call reverted, or holds
 * its data. The account runs them by calling itself. A wallet may send a call that is alone in its
 * batch as a transaction like any other: what the contract it calls reverts with is left as it is.
 */
const explained = Effect.fnUntraced(function* (
  receipt: Receipt.Receipt,
  source: Declared.Source,
  known: Found["known"],
  atomic: boolean,
) {
  const nothing: Found = { known, why: unknown() };
  const outOfGas = (at: Found["known"]): Found => ({
    known: at,
    why: { ...unknown(), outOfGas: true },
  });
  const sent = yield* ask(getTransactionByHash(receipt.transactionHash));
  const carried = sent === null ? undefined : carriedBy(sent);
  if (sent === null || carried === undefined) return nothing;
  const { from, gas, nonce } = sent;
  const list = "authorizationList" in sent ? sent.authorizationList : undefined;
  const block = receipt.blockNumber - 1n;
  const again: Again = { from, carried, block, delegating: list && { list, nonce } };
  const hidden = {
    from,
    call: { to: carried.to, data: carried.data, value: carried.value },
    before: [],
    block,
    stateOverride: undefined,
  };
  const open = (data: Hex.Hex): Opened =>
    atomic && carried.to === from ? opened(carried.data, data) : { data };
  const at = ({ call }: Opened): Found["known"] =>
    known.call === undefined && call !== undefined ? { ...known, call } : known;
  const read = (found: Opened, mined?: bigint) =>
    Effect.map(
      why(Declared.errorsOf(at(found), source), found.data, {
        ...hidden,
        ...(mined !== undefined && { mined }),
      }),
      (why): Found => ({ known: at(found), why }),
    );

  const data = yield* ranAgain(again, gas);
  if (data === undefined) {
    return (yield* usedAll(sent, receipt))
      ? outOfGas(known)
      : yield* read({ data: "0x" }, receipt.blockNumber);
  }
  const found = open(data);
  if (found.data !== "0x" || gas === undefined) return yield* read(found);
  const freely = yield* ranAgain(again);
  return freely === undefined ? outOfGas(at(found)) : yield* read(open(freely));
});

/**
 * Why a transaction reverted, as far as the node can tell. It never fails: a node that does not
 * answer leaves the reason unknown, and the receipt has said what matters.
 */
const foundOf = (
  receipt: Receipt.Receipt,
  source: Declared.Source,
  known: Found["known"],
  atomic: boolean,
): Effect.Effect<Found, never, Transport.Transport> =>
  Effect.catch(explained(receipt, source, known, atomic), () =>
    Effect.succeed({ known, why: unknown() }),
  );

/**
 * The receipts when no transaction reverted. One that did is a failure, with why: a receipt that
 * is given is always of a transaction that succeeded. `places` are those of the transactions, in
 * order, with nothing for one that is in no block. `callOf` says which call a transaction was, by
 * its place among them, and whether it was alone, when that is known. In an `atomic` one, which
 * may carry several calls, what the account gave may say which call it was.
 */
export const succeeded: (
  places: ReadonlyArray<Receipt.Receipt | undefined>,
  source: Declared.Source,
  callOf: (transaction: number) => Omit<Declared.Known, "data">,
  atomic?: boolean,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport.Transport> =
  Effect.fnUntraced(function* (places, source, callOf, atomic = false) {
    const receipts = places.flatMap((receipt) => receipt ?? []);
    const index = places.findIndex((receipt) => receipt?.status === "reverted");
    const reverted = places[index];
    if (reverted === undefined) return receipts;
    const { known, why } = yield* foundOf(reverted, source, callOf(index), atomic);
    return yield* Declared.reverted(known, source, receipts, why);
  });
