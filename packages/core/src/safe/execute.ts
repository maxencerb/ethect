/**
 * A transaction of a Safe is run by whoever sends `execTransaction`, with the signatures of enough
 * owners.
 *
 * ```text
 * the hash        computed from the fields again, and its calls read from them
 * the Safe        owners, threshold, nonce: another nonce than its next one is refused
 * who approved    1. the signatures the transaction has, each checked, of the owners it has now
 *                 2. hashes approved on chain: approvedHashes(owner, hash), when more are needed
 *                 3. who sends it, when it is an owner and `approve: true` says so
 * the try         for a transaction with a gas limit or a refund alone: such a one succeeds and uses
 *                 its nonce when its calls fail inside. It is not sent then              tried.ts
 * execTransaction the first ones that are enough, sorted by owner
 *   it would revert
 *     its calls are run as the Safe, to say which one reverts, and why. A node refuses to run those
 *     that send more ether than there is: the balance of the Safe is read then
 * ```
 *
 * For the contract, an owner who sends it approves it. That is said here before it is used: a
 * program that pays for the transactions of others would approve them unseen.
 */
import { Effect } from "effect";
import type * as Call from "../call/Call.ts";
import * as Calls from "../call/Call.ts";
import * as Err from "../contract/Err.ts";
import type { AbiError } from "../errors/AbiError.ts";
import { asking } from "../internal/limit.ts";
import { SafeError } from "../internal/safeError.ts";
import { withoutSync } from "../internal/synced.ts";
import type * as Address from "../primitives/Address.ts";
import type * as Hex from "../primitives/Hex.ts";
import { getBalance } from "../rpc/namespaces/eth/state.ts";
import { SignerError, type SignerRejected } from "../signer/errors.ts";
import * as Estimate from "../signer/Estimate.ts";
import { sender as senderOf } from "../signer/local/sender.ts";
import { Sender } from "../signer/service.ts";
import type * as Transport from "../transport/service.ts";
import type { TransportUnknownChain } from "../transport/unknownChain.ts";
import {
  type TxLost,
  type TxNoContract,
  type TxPartial,
  TxReverted,
  type TxUnsupported,
} from "../tx/errors.ts";
import { Options } from "../tx/options.ts";
import { answerOf } from "../tx/simulate/simulate.ts";
import { submit } from "../tx/submit.ts";
import type * as Tx from "../tx/Tx.ts";
import { approvedBy, onItsChain, type Reads, type Standing, standing } from "./account.ts";
import { confirmed } from "./confirmations.ts";
import { Contract } from "./contract.ts";
import { operationOf } from "./hash.ts";
import type * as Safe from "./Safe.ts";
import { agreed, ether } from "./refund.ts";
import { type Approval, pack } from "./signatures.ts";
import { canRun, checked, used } from "./transaction.ts";
import { tried } from "./tried.ts";
import type { Reverted } from "../tx/Tx.ts";

/** The call that runs a transaction with these signatures. */
const running = ({ safe, fields }: Safe.Transaction, signatures: Hex.Hex) =>
  Contract(safe).execTransaction(
    fields.to,
    fields.value,
    fields.data,
    operationOf(fields.operation),
    fields.safeTxGas,
    fields.baseGas,
    fields.gasPrice,
    fields.gasToken,
    fields.refundReceiver,
    signatures,
  );

/**
 * Which call of a transaction reverts when the Safe runs them, and with what. A Safe before 1.5.0
 * says of a call that failed only that it did. Nothing when none does alone, or when the node
 * cannot run them this way.
 */
const inner = ({
  safe,
  calls,
}: Safe.Transaction): Effect.Effect<Estimate.Reverted | undefined, never, Transport.Transport> =>
  calls.some(({ operation }) => operation === "delegatecall")
    ? Effect.succeed(undefined)
    : answerOf(undefined, {
        from: safe,
        calls,
        block: "latest",
        stateOverride: undefined,
        blockOverride: undefined,
      }).pipe(
        Effect.map(({ outcomes }) => {
          const call = outcomes.findIndex(({ success }) => !success);
          if (call === -1) return undefined;
          const { data, cause } = outcomes[call]!;
          return new Estimate.Reverted({ call, data, ...(cause && { cause }) });
        }),
        Effect.orElseSucceed(() => undefined),
      );

/**
 * The ether a Safe has not, when it is what a transaction lacks: the contract says `GS013` of it, as
 * of anything else. What it sends itself it has to hold, and still holds after. A call with data may
 * bring some in, and nothing is said of those after it.
 */
const lacking = ({
  safe,
  calls,
}: Safe.Transaction): Effect.Effect<SignerError | undefined, never, Transport.Transport> => {
  /** What it has to hold, and what has left it so far. */
  let sent = 0n;
  let left = 0n;
  for (const { to, value, data } of calls) {
    if (left + value > sent) sent = left + value;
    if (to.toLowerCase() !== safe.toLowerCase()) left += value;
    if (data !== "0x") break;
  }
  if (sent === 0n) return Effect.succeed(undefined);
  return getBalance(safe, "latest").pipe(
    Effect.map((held) =>
      held >= sent
        ? undefined
        : new SignerError({
            reason: { _tag: "InsufficientFunds" },
            message: `The Safe ${safe} holds ${ether(held)}, and this transaction sends ${ether(sent)}. Nothing was sent`,
          }),
    ),
    Effect.orElseSucceed(() => undefined),
  );
};

/** Why the Safe would not run a transaction: the call that reverts, or the ether it has not. */
const refusalOf = (
  transaction: Safe.Transaction,
): Effect.Effect<Estimate.Reverted | SignerError | undefined, never, Transport.Transport> =>
  Effect.flatMap(inner(transaction), (found) =>
    found === undefined ? lacking(transaction) : Effect.succeed<typeof found | SignerError>(found),
  );

/**
 * Hands a transaction and its signatures to a sender, from one of its accounts. A revert is that of
 * the call that failed inside, by its place among the calls of the transaction.
 */
export const send = (
  sender: Sender["Service"],
  transaction: Safe.Transaction,
  signatures: Hex.Hex,
  from: Address.Address,
): Effect.Effect<
  Tx.Pending,
  | AbiError
  | SignerRejected
  | SignerError
  | TxUnsupported
  | TxPartial
  | TxLost
  | Estimate.Reverted
  | Transport.Error,
  Transport.Transport
> =>
  Effect.flatMap(Calls.encode(running(transaction, signatures) as Call.Call), (call) =>
    // the Safe says what became of its transaction, and not the receipt of who executed it
    withoutSync(
      asking(sender, "submit", { calls: [call], atomic: true, from, chainId: transaction.chainId }),
    ),
  ).pipe(
    Effect.catchTag("EstimateReverted", (outer) =>
      Effect.flatMap(refusalOf(transaction), (found) => Effect.fail(found ?? outer)),
    ),
  );

/** Fails unless this is the transaction the Safe runs next. */
const isNext = (transaction: Safe.Transaction, now: Standing): Effect.Effect<void, SafeError> => {
  const { safe, fields } = transaction;
  const { nonce } = fields;
  return nonce === now.nonce
    ? Effect.void
    : Effect.fail(
        nonce < now.nonce
          ? used(transaction)
          : new SafeError({
              reason: { _tag: "Nonce" },
              message: `The Safe ${safe} runs its transactions in order: the one with the nonce ${now.nonce} comes before this one, of nonce ${nonce}`,
            }),
      );
};

/** How a transaction is sent, and what is approved with that. */
interface Said {
  readonly from?: Address.Address;
  readonly approve?: boolean;
  readonly refund?: boolean;
}

/** The signatures of enough owners, as the contract reads them. */
const enough: (
  transaction: Safe.Transaction,
  now: Standing,
  from: Address.Address,
  said: Said,
) => Effect.Effect<Hex.Hex, SafeError | Transport.Error, Reads> = Effect.fnUntraced(function* (
  transaction,
  now,
  from,
  { approve, refund },
) {
  const { safe, safeTxHash } = transaction;
  const { owners, threshold } = now;
  const approvals: Array<Approval> = [...(yield* confirmed(transaction, now))];
  const missing = () =>
    owners.filter((owner) => approvals.every((approval) => approval.owner !== owner));
  if (approvals.length < threshold) {
    const approved = yield* approvedBy(safe, safeTxHash, missing());
    approvals.push(...approved.map((owner) => ({ owner, approved: true }) as const));
  }
  const has = approvals.length;
  const may = has < threshold && missing().includes(from);
  if (may && approve === true) {
    yield* agreed(transaction, refund);
    approvals.push({ owner: from, approved: true });
  }
  if (approvals.length < threshold) {
    const hint = may
      ? approve === true
        ? ""
        : `. ${from}, which sends it, is one of them: \`approve: true\` makes sending it its approval`
      : "";
    return yield* new SafeError({
      reason: { _tag: "NotEnough" },
      message: `${safeTxHash} has ${has} of the ${threshold} signatures it needs. These owners did not sign, with Safe.sign: ${missing().join(", ")}${hint}`,
    });
  }
  return yield* Effect.fromResult(pack(approvals.slice(0, threshold)));
});

/** A revert before anything was sent: that of the call that fails inside, when one is known. */
const reverted = (
  transaction: Safe.Transaction,
  outer: Pick<Reverted<never>, "reason" | "cause">,
): Effect.Effect<never, Reverted<never> | SignerError, Transport.Transport> =>
  Effect.flatMap(
    refusalOf(transaction),
    (found): Effect.Effect<never, Reverted<never> | SignerError> => {
      if (found?._tag === "SignerError") return Effect.fail(found);
      return Effect.fail(
        found === undefined
          ? new TxReverted<never>({
              reason: outer.reason,
              receipts: [],
              ...(outer.cause && { cause: outer.cause }),
            })
          : new TxReverted<never>({
              ...(found.call !== undefined && { call: found.call }),
              reason: Err.decode([], found.data ?? "0x"),
              receipts: [],
              ...(found.cause && { cause: found.cause }),
            }),
      );
    },
  );

/** Runs a transaction that enough owners signed, from an account that pays for it. */
export const execute: (
  transaction: Safe.Transaction,
  options?: Said,
) => Effect.Effect<
  Tx.Pending,
  | SafeError
  | Reverted<never>
  | TxUnsupported
  | TxNoContract
  | TxPartial
  | TxLost
  | SignerRejected
  | SignerError
  | AbiError
  | TransportUnknownChain
  | Transport.Error,
  Sender | Reads
> = Effect.fnUntraced(function* (given, options = {}) {
  const transaction = yield* checked(given);
  yield* onItsChain(transaction);
  yield* canRun(transaction);
  const said = yield* Options;
  const from = yield* senderOf(yield* Sender, options.from ?? said.from);
  const now = yield* standing(transaction.safe);
  yield* isNext(transaction, now);
  const signatures = yield* enough(transaction, now, from, options);
  const call = running(transaction, signatures);
  const [fields = {}, ...others] = [said.fields ?? []].flat() as ReadonlyArray<Tx.Fields>;
  const { safeTxGas, gasPrice } = transaction.fields;
  return yield* Effect.gen(function* () {
    const gas =
      safeTxGas === 0n && gasPrice === 0n
        ? undefined
        : yield* tried(from, yield* Calls.encode(call as Call.Call), fields);
    // through `Tx.submit`: the fields and the capabilities piped around it are for this transaction
    return yield* submit(call, {
      from,
      ...(gas !== undefined && { fields: [{ ...fields, gas }, ...others] }),
    });
  }).pipe(Effect.catchTag("TxReverted", (outer) => reverted(transaction, outer)));
});
