/**
 * Why a mined transaction reverted. A receipt says that it did, and not why: the transaction is
 * run again, before its block and after it.
 *
 * ```text
 * eth_getTransactionByHash(hash)                          what was sent            ┐ sent together
 * eth_getBlockByHash(blockHash)                           the time of its block    ┘
 * eth_call({ from, to, data, … }, block - 1, {}, { number, time })                 ┐ sent together
 * eth_call({ from, to, data, …, gasPrice }, block)                                 ┘
 *   what the two and the receipt say together                                      ../replay.ts
 * when that is a revert with no data
 *   eth_call after its block, with no `gas`               it passes: it ran out of gas
 *   an error that knows of such a revert is asked         ../why.ts: `Deploy.AlreadyDeployed`
 * ```
 *
 * - **The run before** is given the number and the time of its block: most of what a contract looks
 *   at. A node that takes no field of a block is asked without them.
 * - **The run after** is in its own block, at the price it paid. A sender that cannot pay twice is
 *   run at no price.
 * - Authorizations (EIP-7702) go along: without the code they give, the call does something else.
 *   So do the names of its blobs (EIP-4844), which a contract can read.
 *   Each is good at one nonce, so the sender has the one it had before its block.
 * - One that passes both times ran out of gas when its receipt says that it used all it was given.
 *   On a chain that charges for the limit (Monad) every receipt says so, and this one says nothing.
 * - A transaction that does not say what it carries, of a type this library does not know, cannot
 *   be run again.
 * - All of it takes ten seconds at most: the receipt has said what matters. What is read first has
 *   four of them, and each run six: what arrived in time counts. A revert with no data takes six
 *   more, and is left as it is after that.
 */
import { Effect, Option, Result } from "effect";
import { type Opened, opened } from "../../delegation/batch.ts";
import { ask } from "../../internal/ask.ts";
import { chainOf } from "../../internal/chain.ts";
import { chargesLimit } from "../../internal/chargesLimit.ts";
import type { Carried } from "../../internal/content.ts";
import { cannotPay } from "../../internal/halts.ts";
import { refused } from "../../internal/unserved.ts";
import { getBlockByHash } from "../../rpc/namespaces/eth/blocks.ts";
import { getTransactionByHash } from "../../rpc/namespaces/eth/transactions.ts";
import type * as Receipt from "../../rpc/shapes/chain/Receipt.ts";
import type * as Transaction from "../../rpc/shapes/chain/Transaction.ts";
import type * as StateOverride from "../../rpc/shapes/execution/StateOverride.ts";
import type * as TransactionRequest from "../../rpc/shapes/execution/TransactionRequest.ts";
import * as Transport from "../../transport/service.ts";
import * as Declared from "../declared.ts";
import type { TxReverted } from "../errors.ts";
import { fits, runs, twice, unanswered } from "../replay.ts";
import { why } from "../why.ts";
import { carriedBy } from "./known.ts";

/** How long what is read before the two runs may take. */
const PATIENCE = "4 seconds";

/** How long what is asked of a revert with no data may take. */
const MORE = "6 seconds";

/** What a transaction asks for, as a call that pays nothing, with the lists it came with. */
const requestOf = (
  sent: Transaction.Transaction,
  { to, data, value }: Carried,
): TransactionRequest.TransactionRequest => ({
  from: sent.from,
  data,
  value,
  ...(sent.gas != null && { gas: sent.gas }),
  ...(to !== undefined && { to }),
  ...("accessList" in sent && sent.accessList.length > 0 && { accessList: sent.accessList }),
  ...("authorizationList" in sent && { authorizationList: sent.authorizationList }),
  ...("blobVersionedHashes" in sent && { blobVersionedHashes: sent.blobVersionedHashes }),
});

/** What a transaction was given and what it used, on a chain that may charge for the limit. */
const gasOf = Effect.fnUntraced(function* (
  sent: Transaction.Transaction,
  { gasUsed }: Receipt.Receipt,
) {
  const chain = chainOf(yield* Transport.Transport)?.id ?? ("chainId" in sent && sent.chainId);
  return {
    gas: sent.gas,
    gasUsed,
    chargesLimit: chargesLimit(chain || undefined),
    authorizes: "authorizationList" in sent,
  };
});

/** What the node has of a transaction that reverted, and how it is run again. */
interface Again {
  readonly sent: Transaction.Transaction;
  readonly carried: Carried;
  readonly request: TransactionRequest.TransactionRequest;
  /** Whether its receipt says that it used all the gas it was given. */
  readonly usedAll: boolean;
  /** Runs it before its block and after it, on a state that may be changed. It never fails. */
  readonly run: (
    state?: StateOverride.StateOverride,
  ) => Effect.Effect<Declared.Known, never, Transport.Transport>;
}

/** Reads a transaction, to run it again. What is known without running it, when it cannot be. */
const readAgain = Effect.fnUntraced(function* (
  receipt: Receipt.Receipt,
): Effect.fn.Return<Result.Result<Again, Declared.Known>, never, Transport.Transport> {
  const { blockHash, blockNumber: number, effectiveGasPrice: gasPrice } = receipt;
  const [found, block] = yield* Effect.all(
    [
      Effect.timeoutOption(ask(getTransactionByHash(receipt.transactionHash)), PATIENCE).pipe(
        Effect.result,
      ),
      // a block that cannot be read is not pretended
      Effect.timeoutOption(ask(getBlockByHash(blockHash, false)), PATIENCE).pipe(
        Effect.map(Option.getOrNull),
        Effect.orElseSucceed(() => null),
      ),
    ],
    { concurrency: "unbounded" },
  );
  if (Result.isFailure(found)) return Result.fail(unanswered(found.failure));
  const sent = Option.getOrNull(found.success);
  const carried = sent === null ? undefined : carriedBy(sent);
  if (sent === null || carried === undefined) return Result.fail(unanswered());
  const request = requestOf(sent, carried);
  const spent = yield* gasOf(sent, receipt);
  const usedAll = spent.gas === spent.gasUsed && !spent.chargesLimit;
  const own = "authorizationList" in sent ? { [sent.from]: { nonce: sent.nonce } } : undefined;

  const run = (state?: StateOverride.StateOverride) => {
    const before = own === undefined ? state : { ...state, ...own };
    const plainly = runs(request, number - 1n, before);
    return Effect.map(
      twice(
        block === null
          ? plainly
          : runs(request, number - 1n, before ?? {}, { number, time: block.timestamp }).pipe(
              Effect.catchIf(refused, () => plainly),
            ),
        runs({ ...request, ...(gasPrice != null && { gasPrice }) }, number, state).pipe(
          Effect.catchIf(cannotPay, () => runs(request, number, state)),
        ),
        fits(spent),
      ),
      (known): Declared.Known => {
        if (known.unsure?.replay !== "inconclusive" || known.data !== undefined) return known;
        // it passes both times
        const hint = usedAll ? "gas" : receipt.transactionIndex === 0 ? "first" : undefined;
        return { unsure: { ...known.unsure, ...(hint && { hint }) } };
      },
    );
  };
  return Result.succeed({ sent, carried, request, usedAll, run });
});

/** Which call reverted, as far as it is known, and why. */
interface Found {
  readonly place: Pick<Declared.Known, "call" | "alone">;
  readonly why: Declared.Why;
}

/**
 * Which call of a transaction reverted, and why. It never fails.
 *
 * That of calls an account ran as one (`atomic`) is opened: it says which call reverted, or holds
 * its data. The account runs them by calling itself. A wallet may send a call that is alone in its
 * batch as a transaction like any other: what the contract it calls reverts with is left as it is.
 */
const foundOf = Effect.fnUntraced(function* (
  receipt: Receipt.Receipt,
  source: Declared.Source,
  place: Found["place"],
  atomic: boolean,
): Effect.fn.Return<Found, never, Transport.Transport> {
  const read = yield* readAgain(receipt);
  if (Result.isFailure(read)) {
    return { place, why: Declared.read(Declared.errorsOf(place, source), read.failure) };
  }
  const { sent, carried, request, usedAll, run } = read.success;
  const known = yield* run();
  const open = (data: Declared.Known["data"]): Partial<Opened> => {
    if (data === undefined) return {};
    return atomic && carried.to === sent.from ? opened(carried.data, data) : { data };
  };
  const at = ({ call }: Partial<Opened>): Found["place"] =>
    place.call === undefined && call !== undefined ? { ...place, call } : place;

  const first = open(known.data);
  const plain: Found = {
    place: at(first),
    why: {
      ...Declared.read(Declared.errorsOf(at(first), source), { ...known, data: first.data }),
      ...(known.unsure?.hint === "gas" && { outOfGas: true }),
    },
  };
  if (plain.why.outOfGas || (first.data ?? "0x") !== "0x") return plain;

  const more = Effect.gen(function* () {
    let last = first;
    // with no limit, unless its receipt says that a lack of gas is not what it did
    if (first.data !== undefined && sent.gas != null && (known.unsure === undefined || usedAll)) {
      const { gas: _, ...free } = request;
      const { data } = yield* runs(free, receipt.blockNumber);
      if (data === undefined) {
        const { unsure: _, ...sure } = known;
        const why = { ...Declared.read([], { ...sure, data: "0x" }), outOfGas: true } as const;
        return { place: at(first), why };
      }
      // what is only likely stays: its receipt spoke for it
      if (known.unsure === undefined) last = open(data);
    }
    const reason = yield* why(
      Declared.errorsOf(at(last), source),
      { ...known, data: last.data },
      {
        from: sent.from,
        call: { to: carried.to, data: carried.data, value: carried.value },
        before: [],
        block: receipt.blockNumber - 1n,
        stateOverride: undefined,
        blockOverride: undefined,
        mined: { number: receipt.blockNumber, again: run },
      },
    );
    return { place: at(last), why: reason };
  });
  // a node that does not answer leaves what is known
  return yield* Effect.timeoutOption(more, MORE).pipe(
    Effect.map(Option.getOrElse(() => plain)),
    Effect.orElseSucceed(() => plain),
  );
});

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
  callOf: (transaction: number) => Pick<Declared.Known, "call" | "alone">,
  atomic?: boolean,
) => Effect.Effect<ReadonlyArray<Receipt.Receipt>, TxReverted<unknown>, Transport.Transport> =
  Effect.fnUntraced(function* (places, source, callOf, atomic = false) {
    const receipts = places.flatMap((receipt) => receipt ?? []);
    const index = places.findIndex((receipt) => receipt?.status === "reverted");
    const reverted = places[index];
    if (reverted === undefined) return receipts;
    const { place, why } = yield* foundOf(reverted, source, callOf(index), atomic);
    return yield* Declared.reverted(place, source, receipts, why);
  });
