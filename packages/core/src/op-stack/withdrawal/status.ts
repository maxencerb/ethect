/**
 * Where a withdrawal stands, read on the L1 from the contracts that decide.
 *
 * ```text
 * the portal                       finalised?  → Finalized
 *                                  paused?     → Paused
 *                                  no AnchorStateRegistry → WithdrawalUnsupported
 * the last proofs made for it      OptimismPortal.checkWithdrawal, and how the game of each goes
 *   one the portal takes now       → ReadyToFinalize
 *   one whose game is sound        → ChallengePeriod, with the proof that ends first
 * the games                        candidates.ts
 *   some it can be proved with     → ReadyToProve
 *   none                           → WaitingToProve
 * ```
 */
import { Effect, Option, Result } from "effect";
import { all } from "../../call/all.ts";
import type * as Call from "../../call/Call.ts";
import { timestamp } from "../../call/state.ts";
import * as Fn from "../../contract/Fn.ts";
import { onChain } from "../../internal/onChain.ts";
import type * as Address from "../../primitives/Address.ts";
import type { Transport } from "../../transport/service.ts";
import type { TransportUnknownChain } from "../../transport/unknownChain.ts";
import * as Definitions from "../OptimismPortal.ts";
import type { Status, Withdrawal } from "../Withdrawal.ts";
import { candidates, finalizableAt, type Portal, soonest } from "./candidates.ts";
import { WithdrawalUnsupported } from "./errors.ts";
import * as Games from "./games.ts";
import { at } from "./moments.ts";

/** What the portals before version 4 have none of, or not all. */
const settings = {
  registry: Fn.optional(Definitions.anchorStateRegistry),
  factory: Fn.optional(Definitions.disputeGameFactory),
  maturity: Fn.optional(Definitions.proofMaturityDelaySeconds),
  finality: Fn.optional(Definitions.disputeGameFinalityDelaySeconds),
  proofs: Fn.optional(Definitions.numProofSubmitters),
};

/** How many proofs are looked at, the last ones. Anyone can add one: their number has no end. */
const PROOFS = 10n;

/** The accounts that made the last proofs of a withdrawal, each once. */
const submittersOf = Effect.fnUntraced(function* ({ portal, hash }: Withdrawal, count: bigint) {
  const indexes: Array<bigint> = [];
  for (let index = count > PROOFS ? count - PROOFS : 0n; index < count; index++) {
    indexes.push(index);
  }
  const accounts = yield* Effect.forEach(
    indexes,
    (index) => Definitions.proofSubmitters(hash, index).at(portal),
    { concurrency: "unbounded" },
  );
  return [...new Set(accounts)];
});

/** The proof of an account: whether the portal takes it now, and else when it should. */
const proofOf = Effect.fnUntraced(function* (
  { portal: address, hash }: Withdrawal,
  portal: Portal,
  submitter: Address.Address,
) {
  const made = yield* Definitions.provenWithdrawals(hash, submitter).at(address);
  const proof = { submitter, game: made.disputeGameProxy, provenAt: at(made.timestamp) };
  const [checked, course] = yield* Effect.all(
    [
      // a revert says no, whatever its reason: only a failure of the node is one here
      all([Definitions.checkWithdrawal(hash, submitter).at(address)], { mode: "result" }),
      Games.course(portal.registry, made.disputeGameProxy),
    ],
    { concurrency: "unbounded" },
  );
  return {
    proof,
    taken: Result.isSuccess(checked[0]),
    course,
    moment: finalizableAt(portal, course, made.timestamp),
  };
});

export const status: (
  withdrawal: Withdrawal,
) => Effect.Effect<
  Status,
  WithdrawalUnsupported | TransportUnknownChain | Call.Error,
  Call.Reader | Transport
> = Effect.fnUntraced(function* (withdrawal) {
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
  });
  if (read.finalized) return { _tag: "Finalized" };
  const { registry, factory, maturity, finality, proofs } = read;
  const said = Option.all({ registry, factory, maturity, finality, proofs });
  if (Option.isNone(said)) return yield* new WithdrawalUnsupported({ portal: address });
  if (read.paused) return { _tag: "Paused" };

  const [gameType, submitters] = yield* Effect.all(
    [
      Games.Registry(said.value.registry).respectedGameType(),
      submittersOf(withdrawal, said.value.proofs),
    ],
    { concurrency: "unbounded" },
  );
  const portal: Portal = { ...said.value, gameType, now: read.now };
  const made = yield* Effect.forEach(
    submitters,
    (submitter) => proofOf(withdrawal, portal, submitter),
    { concurrency: "unbounded" },
  );
  const taken = made.find((one) => one.taken);
  if (taken !== undefined) return { _tag: "ReadyToFinalize", proof: taken.proof };
  const [first] = made
    .filter(({ course }) => course.sound)
    .sort((a, b) => soonest(a.moment, b.moment));
  if (first !== undefined) {
    return {
      _tag: "ChallengePeriod",
      proof: first.proof,
      ...(first.moment !== undefined && { until: at(first.moment) }),
      resolved: first.course.resolvedAt !== undefined,
    };
  }

  const found = yield* candidates(withdrawal, portal);
  const [game, ...others] = found.games;
  if (game !== undefined) return { _tag: "ReadyToProve", games: [game, ...others] };
  return {
    _tag: "WaitingToProve",
    ...(found.until !== undefined && { until: at(found.until) }),
  };
});
