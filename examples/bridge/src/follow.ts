import { Effect, Schedule, Stream, Struct } from "effect";
import { Abi, type Address, Call, Transport, Tx } from "@ethect/core";
import { Deposit, OptimismPortal, Withdrawal } from "@ethect/core/op-stack";
import * as Portal from "@ethect/core/op-stack/OptimismPortal";
import { Eth, type Receipt } from "@ethect/core/rpc";
import { bring, enough } from "./bridge.ts";
import { ethereum, GAS, l2, PACE } from "./chains.ts";
import { type Failure, inWords } from "./errors.ts";
import { type Transfer, update } from "./transfers.ts";

/** Where a transfer is, before the last two steps of a withdrawal. */
export type Place =
  | { readonly _tag: "Asked" }
  | { readonly _tag: "Mining" }
  | { readonly _tag: "Crossing" }
  | { readonly _tag: "Arrived" }
  /** The token did not come out on the L2. It is in the bridge, and can be asked for again. */
  | { readonly _tag: "Undelivered"; readonly retry: Call.Call<unknown, never> }
  | { readonly _tag: "Started"; readonly withdrawals: ReadonlyArray<Withdrawal.Withdrawal> }
  | { readonly _tag: "Failed"; readonly text: string };

const isOver = (error: { readonly _tag: string }) =>
  Tx.isOutcome(error) || error._tag === "DepositMissing" || error._tag === "DepositUndelivered";

/** Asks again while nobody answers: a node that is away says nothing of a transfer. */
const patiently = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.retry(effect, {
    while: (error) => !isOver(error),
    schedule: Schedule.spaced("3 seconds"),
  });

/**
 * Keeps the transactions as the chain has them, once they are in a block. The nonce tells soon when
 * a block that is undone takes one with it. A batch is known by its wallet alone until then.
 */
const settled = ({ id }: Transfer, receipts: ReadonlyArray<Receipt.Receipt>) =>
  Effect.gen(function* () {
    const hashes = receipts.map(({ transactionHash }) => transactionHash);
    const sent = yield* Effect.forEach(hashes, (hash) => Eth.getTransactionByHash(hash));
    const [transaction] = sent;
    const nonces = sent.flatMap((one) => one?.nonce ?? []);
    if (!transaction || nonces.length < hashes.length) return undefined;
    const chainId = yield* Transport.chainId;
    const first: Tx.Transactions = {
      _tag: "Transactions",
      hashes,
      nonces,
      from: transaction.from,
      chainId,
    };
    update(id, (kept) => ({ ...kept, first }));
    return first;
  });

const Messenger = Abi.parse(["function successfulMessages(bytes32 hash) view returns (bool)"]);

/** What runs again the message of a token that failed on the L2. None once it went through. */
const retryOf = ({ messageHash, receipts }: Deposit.Undelivered) =>
  Effect.gen(function* () {
    for (const { transactionHash } of receipts) {
      const failed = yield* Eth.getTransactionByHash(transactionHash);
      if (!failed?.to || failed.input === undefined) continue;
      if (yield* Messenger(failed.to).successfulMessages(messageHash)) return undefined;
      return { to: failed.to, data: failed.input };
    }
    return undefined;
  });

const followDeposit = (transfer: Transfer, first: Tx.Pending, tell: (place: Place) => void) =>
  Effect.gen(function* () {
    tell({ _tag: "Mining" });
    const mined = yield* Tx.wait(first).pipe(patiently);
    const known = yield* settled(transfer, mined).pipe(patiently);
    tell({ _tag: "Crossing" });
    // The hash on the L2 is made of the block on Ethereum: that block has to stay.
    const receipts = yield* Tx.wait(known ?? first, { confirmations: 5 }).pipe(patiently);
    const place = yield* Effect.gen(function* () {
      yield* Deposit.wait(Deposit.of(l2, receipts.at(-1)!));
      return { _tag: "Arrived" } as const;
    }).pipe(
      Effect.catchTag("DepositUndelivered", (error) =>
        Effect.map(retryOf(error), (retry): Place =>
          retry ? { _tag: "Undelivered", retry } : { _tag: "Arrived" },
        ),
      ),
      Transport.on(l2),
      patiently,
    );
    tell(place);
  }).pipe(Transport.on(ethereum));

const followWithdrawal = (transfer: Transfer, first: Tx.Pending, tell: (place: Place) => void) =>
  Effect.gen(function* () {
    tell({ _tag: "Mining" });
    const receipts = yield* Tx.wait(first).pipe(patiently);
    yield* settled(transfer, receipts).pipe(patiently);
    const logs = receipts.flatMap(({ logs }) => logs);
    const withdrawals = yield* Withdrawal.of(l2, { logs }).pipe(patiently);
    tell({ _tag: "Started", withdrawals });
  }).pipe(Transport.on(l2));

/** Says where a transfer is, from its first transaction, until it is on the other side. */
export const follow = (transfer: Transfer, tell: (place: Place) => void) => {
  const { first, direction } = transfer;
  if (first === undefined) return Effect.sync(() => tell({ _tag: "Asked" }));
  const [followed, chain] =
    direction === "deposit"
      ? [followDeposit(transfer, first, tell), ethereum]
      : [followWithdrawal(transfer, first, tell), l2];
  return followed.pipe(
    Effect.catch((error: Failure) =>
      Effect.sync(() => tell({ _tag: "Failed", text: inWords(error, chain) })),
    ),
  );
};

/** What a person can do now for a withdrawal, and what it costs on Ethereum. */
export interface Ready {
  readonly fee: bigint;
  /** Why it cannot be done after all: no ether for the gas, a node that gives no proof. */
  readonly problem?: string;
}

export interface Standing {
  readonly status: Withdrawal.Status;
  /** It was proved already, with a claim that was refused since. */
  readonly again: boolean;
  readonly ready?: Ready;
  /** What the next step should cost, at the price of now, while it cannot be signed yet. */
  readonly later?: bigint;
}

const STEPS = { ReadyToProve: "prove", ReadyToFinalize: "finish" } as const;

/** The transaction that is due on Ethereum, if one is. */
const due = (withdrawal: Withdrawal.Withdrawal, status: Withdrawal.Status) => {
  switch (status._tag) {
    case "ReadyToProve":
      return Withdrawal.prove(withdrawal, status.games).pipe(Transport.on(l2));
    case "ReadyToFinalize":
      return Effect.succeed(Withdrawal.finalize(withdrawal, status.proof));
    default:
      return Effect.succeed(undefined);
  }
};

const priceOf = (
  call: Call.Call<unknown, Portal.ProveError | Portal.FinalizeError>,
  account: Address.Address,
) =>
  Effect.gen(function* () {
    const { fee, maxFee } = yield* Tx.estimate(call, { from: account });
    const short = yield* enough(maxFee, yield* Call.balance(account), ethereum).pipe(
      Effect.as(undefined),
      Effect.catch(({ message }) => Effect.succeed(message)),
    );
    return { fee, ...(short && { problem: short }) };
  });

/** Says where a withdrawal stands on Ethereum, and says it again each time it changes. */
export const stand = (
  withdrawal: Withdrawal.Withdrawal,
  account: Address.Address | undefined,
  tell: (standing: Standing) => void,
) =>
  Withdrawal.changes(withdrawal, { interval: PACE }).pipe(
    Stream.switchMap((status) =>
      Stream.fromEffect(
        Effect.gen(function* () {
          const isOpen = status._tag === "ReadyToProve" || status._tag === "WaitingToProve";
          const portal = OptimismPortal(withdrawal.portal);
          const again = isOpen && (yield* portal.numProofSubmitters(withdrawal.hash)) > 0n;
          // Ethereum does not know that the L2 changed its mind: a withdrawal it undid stays "to prove".
          const { transactionHash } = withdrawal;
          const receipt = isOpen
            ? yield* Eth.getTransactionReceipt(transactionHash).pipe(Transport.on(l2))
            : undefined;
          if (receipt === null) {
            const problem = `${l2.name} took this withdrawal back: what you moved is in your account there`;
            return tell({ status, again, ready: { fee: 0n, problem } });
          }
          tell({ status, again });
          const wait = { WaitingToProve: GAS.prove, ChallengePeriod: GAS.finish };
          if (status._tag in wait) {
            const gas = wait[status._tag as keyof typeof wait];
            return tell({ status, again, later: gas * (yield* Eth.gasPrice()) });
          }
          if (account === undefined) return;
          const call = yield* due(withdrawal, status);
          if (call === undefined) return;
          tell({ status, again, ready: yield* priceOf(call, account) });
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              const chain = status._tag === "ReadyToProve" ? l2 : ethereum;
              tell({ status, again: false, ready: { fee: 0n, problem: inWords(error, chain) } });
            }),
          ),
          Effect.retry(Schedule.spaced("30 seconds")),
        ),
      ),
    ),
    Stream.runDrain,
    Effect.retry(Schedule.spaced("3 seconds")),
    Transport.on(ethereum),
    Effect.ignore,
  );

/** What the portal may refuse the last two steps with, to read the reason of a revert. */
const errors = [
  Portal.AlreadyFinalized,
  Portal.CallPaused,
  Portal.InvalidDisputeGame,
  Portal.ImproperDisputeGame,
  Portal.InvalidRootClaim,
  Portal.ProofNotOldEnough,
] as const;

/** Waits for the transaction on Ethereum that is on its way, then forgets it. Gives what to say. */
export const settleNext = ({ id, next }: Transfer) =>
  Effect.gen(function* () {
    if (next === undefined) return "";
    const text = yield* Tx.wait(next.pending, { errors }).pipe(
      patiently,
      Transport.on(ethereum),
      Effect.as(""),
      Effect.catch((error) => Effect.succeed(inWords(error, ethereum))),
    );
    update(id, Struct.omit(["next"]));
    return text;
  });

/** Signs the step that is due, and keeps it. Gives what to say. */
export const advance = (
  { id }: Transfer,
  withdrawal: Withdrawal.Withdrawal,
  account: Address.Address,
  say: (text: string) => void,
) =>
  Effect.gen(function* () {
    // Asked again: the page may have been open since yesterday.
    const status = yield* Withdrawal.status(withdrawal);
    if (status._tag === "Finalized") return "Somebody has finished this withdrawal already";
    const call = yield* due(withdrawal, status);
    if (call === undefined || !(status._tag in STEPS)) return "There is nothing to sign yet";
    say(`Your wallet goes to ${ethereum.name}…`);
    yield* bring(ethereum);
    say("Confirm in your wallet");
    const pending = yield* Tx.submit(call, { from: account });
    const step = STEPS[status._tag as keyof typeof STEPS];
    update(id, (kept) => ({ ...kept, next: { withdrawal: withdrawal.hash, step, pending } }));
    return "";
  }).pipe(Transport.on(ethereum));

/** Asks the L2 again for a token that did not come out. Anyone can. */
export const redeliver = (retry: Call.Call<unknown, never>, say: (text: string) => void) =>
  Effect.gen(function* () {
    yield* bring(l2);
    say("Confirm in your wallet");
    // Said, not estimated: the messenger succeeds with too little gas, and the token stays behind.
    const pending = yield* Tx.submit(retry, { fields: { gas: 700_000n } });
    say(`Asking ${l2.name} again…`);
    yield* Tx.wait(pending);
  }).pipe(Transport.on(l2));
