/**
 * Where a withdrawal stands, read on the L1 from the contracts that decide.
 *
 * ```text
 * the portal                       finalised?  → Finalized. For a message of the messenger of the L2,
 *                                              a token's, the one of the L1 says if it failed
 *                                  paused?     → Paused
 *                                  no AnchorStateRegistry → WithdrawalUnsupported
 * the proofs made for it           of one account when it is named, else of all that made one.
 *                                  Most have one, whose account is read with the portal
 *   deleted since                  not looked at: it is all zeros
 *   not seen yet by this node      a failure: it is behind the one that counted them
 *                                  OptimismPortal.checkWithdrawal, read with each
 *   used since the first read      → Finalized
 *   one the portal takes now       → ReadyToFinalize
 *                                  how the game of each goes
 *   one whose game is sound        → ChallengePeriod, with the proof that ends first
 *   those whose game is not        the latest is said beside what comes: it was refused
 * the games                        candidates.ts
 *   some it can be proved with     → ReadyToProve
 *   none                           → WaitingToProve
 * ```
 */
import { DateTime, Effect, Option, Result } from "effect";
import { all } from "../../call/all.ts";
import type * as Call from "../../call/Call.ts";
import { timestamp } from "../../call/state.ts";
import * as Fn from "../../contract/Fn.ts";
import * as Bytes from "../../crypto/bytes.ts";
import { TransportError } from "../../errors/TransportError.ts";
import { onChain } from "../../internal/onChain.ts";
import type * as Address from "../../primitives/Address.ts";
import * as Hash from "../../primitives/Hash.ts";
import type { Transport } from "../../transport/service.ts";
import type { TransportUnknownChain } from "../../transport/unknownChain.ts";
import { failedMessages, runs, successfulMessages } from "../messenger.ts";
import * as Definitions from "../OptimismPortal.ts";
import { L2_MESSENGER } from "../predeploys.ts";
import type { Status, Withdrawal } from "../Withdrawal.ts";
import { candidates, finalizableAt, type Portal, soonest } from "./candidates.ts";
import { WithdrawalUnsupported } from "./errors.ts";
import * as Games from "./games.ts";
import { at } from "./moments.ts";

/** What the portals before version 4 have none of, or not all. */
export const settings = {
  registry: Fn.optional(Definitions.anchorStateRegistry),
  factory: Fn.optional(Definitions.disputeGameFactory),
  maturity: Fn.optional(Definitions.proofMaturityDelaySeconds),
  finality: Fn.optional(Definitions.disputeGameFinalityDelaySeconds),
  proofs: Fn.optional(Definitions.numProofSubmitters),
};

/** How many are read at once, of a list whose length anyone can add to. */
const PAGE = 100;

/** The first account that proved a withdrawal. None when there is no proof. */
const firstSubmitter = Fn.optional(Definitions.proofSubmitters);

/**
 * The accounts that proved a withdrawal after the `known` ones, each once: one that proves it
 * again is listed again.
 */
const submittersAfter = Effect.fnUntraced(function* (
  known: ReadonlyArray<Address.Address>,
  { portal, hash }: Withdrawal,
  count: bigint,
) {
  const accounts = new Set<Address.Address>();
  for (let start = known.length; start < count; start += PAGE) {
    const page = yield* Effect.forEach(
      Array.from({ length: Math.min(PAGE, Number(count) - start) }, (_, index) => start + index),
      (index) => Definitions.proofSubmitters(hash, BigInt(index)).at(portal),
      { concurrency: "unbounded" },
    );
    for (const account of page) accounts.add(account);
  }
  return [...accounts].filter((account) => !known.includes(account));
});

/**
 * The proof of an account, and whether the portal takes it now. None when it made none, or when it
 * was deleted: anyone can delete one whose game was lost or blacklisted. `counted` is how many
 * proofs were listed already. A list only grows: a node that has fewer is behind, and one that has
 * not seen a proof must not say that there is none, or the withdrawal is proved again.
 */
const proofOf = Effect.fnUntraced(function* (
  { portal, hash }: Withdrawal,
  submitter: Address.Address,
  counted: bigint,
) {
  // A check that reverts says no, whatever its reason: only a failure of the node is one here. It
  // reverts too once the withdrawal is finalised, which a block since the first read may have
  // done: the four are of one block.
  const [listed, made, checked, finalized] = yield* all(
    [
      Definitions.numProofSubmitters(hash).at(portal),
      Definitions.provenWithdrawals(hash, submitter).at(portal),
      Definitions.checkWithdrawal(hash, submitter).at(portal),
      Definitions.finalizedWithdrawals(hash).at(portal),
    ],
    { mode: "result" },
  );
  if ((yield* Effect.fromResult(listed)) < counted) {
    return yield* new TransportError({
      reason: { _tag: "MalformedResponse", body: null },
      message: `The node is behind the one that answered before it: it has not seen every proof of the withdrawal ${hash}. Ask again`,
    });
  }
  const { timestamp: provenAt, disputeGameProxy: game } = yield* Effect.fromResult(made);
  if (provenAt === 0n) return [];
  return [
    {
      proof: { submitter, game, provenAt: at(provenAt) },
      provenAt,
      taken: Result.isSuccess(checked),
      finalized: Result.getOrElse(finalized, () => false),
    },
  ];
});

/**
 * What is left of a finalised withdrawal: the message that failed on the L1 and did not go through
 * since. The portal tells nothing of the call it made. The messenger keeps what became of its own
 * messages, by the hash of the call that runs them, which is the data of the withdrawal.
 */
const finalized = Effect.fnUntraced(function* (withdrawal: Withdrawal, readAt: DateTime.Utc) {
  const over: Status.Finalized = { _tag: "Finalized", readAt };
  const { sender, target: messenger, data, gasLimit: gas } = withdrawal;
  const messageHash = Hash.keccak256(Bytes.fromDigits(data, 2));
  if (sender !== L2_MESSENGER || !runs(data, messageHash)) return over;
  const { failed, succeeded } = yield* all({
    failed: failedMessages(messageHash).at(messenger),
    succeeded: successfulMessages(messageHash).at(messenger),
  });
  if (!failed || succeeded) return over;
  return { ...over, undelivered: { messageHash, messenger, data, gas } };
});

export const status: (
  withdrawal: Withdrawal,
  options?: { readonly submitter?: Address.Address },
) => Effect.Effect<
  Status,
  WithdrawalUnsupported | TransportUnknownChain | Call.Error,
  Call.Reader | Transport
> = Effect.fnUntraced(function* (withdrawal, options) {
  const { sourceId, portal: address, hash } = withdrawal;
  yield* onChain(sourceId, "The withdrawal", "ask for its status");
  const read = yield* all({
    finalized: Definitions.finalizedWithdrawals(hash).at(address),
    paused: Definitions.paused().at(address),
    now: timestamp,
    registry: settings.registry().at(address),
    factory: settings.factory().at(address),
    maturity: settings.maturity().at(address),
    finality: settings.finality().at(address),
    proofs: settings.proofs(hash).at(address),
    first: firstSubmitter(hash, 0n).at(address),
  });
  const readAt = at(read.now);
  if (read.finalized) return yield* finalized(withdrawal, readAt);
  const { registry, factory, maturity, finality, proofs } = read;
  const said = Option.all({ registry, factory, maturity, finality, proofs });
  if (Option.isNone(said))
    return yield* new WithdrawalUnsupported({
      reason: { _tag: "OldPortal", portal: address },
    });
  if (read.paused) return { _tag: "Paused", readAt };

  const submitter = options?.submitter;
  const known = submitter === undefined ? Option.toArray(read.first) : [submitter];
  const proofsOf = (accounts: ReadonlyArray<Address.Address>) =>
    Effect.forEach(accounts, (account) => proofOf(withdrawal, account, said.value.proofs), {
      concurrency: PAGE,
    });
  const [games, ofKnown, after] = yield* Effect.all(
    [
      all({
        gameType: Games.Registry(said.value.registry).respectedGameType(),
        count: Games.Factory(said.value.factory).gameCount(),
      }),
      proofsOf(known),
      submitter === undefined
        ? submittersAfter(known, withdrawal, said.value.proofs)
        : Effect.succeed([]),
    ],
    { concurrency: "unbounded" },
  );
  const made = [...ofKnown, ...(yield* proofsOf(after))].flat();
  if (made.some((one) => one.finalized)) return yield* finalized(withdrawal, readAt);
  const taken = made.find((one) => one.taken);
  if (taken !== undefined) return { _tag: "ReadyToFinalize", readAt, proof: taken.proof };
  const portal: Portal = { ...said.value, now: read.now };
  const [first] = (yield* Effect.forEach(
    made,
    ({ proof, provenAt }) =>
      Effect.map(Games.course(portal.registry, proof.game), (course) => ({
        proof,
        course,
        moment: finalizableAt(portal, course, provenAt),
      })),
    { concurrency: PAGE },
  ))
    .filter(({ course }) => course.sound)
    .sort((a, b) => soonest(a.moment, b.moment));
  if (first !== undefined) {
    return {
      _tag: "ChallengePeriod",
      readAt,
      proof: first.proof,
      ...(first.moment !== undefined && { until: at(first.moment) }),
      resolved: first.course.resolvedAt !== undefined,
    };
  }

  // every proof there is was made with a game that fell since: the portal takes none at the start
  const [fallen] = made.toSorted((a, b) => DateTime.Order(b.proof.provenAt, a.proof.provenAt));
  const refused = fallen !== undefined && { refused: fallen.proof };
  const found = yield* candidates(withdrawal, portal, games);
  const [game, ...others] = found.games;
  if (game !== undefined)
    return { _tag: "ReadyToProve", readAt, games: [game, ...others], ...refused };
  return {
    _tag: "WaitingToProve",
    readAt,
    ...(found.until !== undefined && { until: at(found.until) }),
    ...refused,
  };
});
