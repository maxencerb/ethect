/** What a portal says of itself, for every withdrawal that comes out of it. */
import { Effect, type Option } from "effect";
import { all } from "../../call/all.ts";
import * as Fn from "../../contract/Fn.ts";
import type * as Address from "../../primitives/Address.ts";
import {
  anchorStateRegistry,
  disputeGameFactory,
  disputeGameFinalityDelaySeconds,
  proofMaturityDelaySeconds,
} from "../OptimismPortal.ts";
import { WithdrawalUnsupported } from "./errors.ts";
import * as Games from "./games.ts";

// what the portals before version 4 have none of, or not all
const registry = Fn.optional(anchorStateRegistry);
const factory = Fn.optional(disputeGameFactory);
const maturity = Fn.optional(proofMaturityDelaySeconds);
const finality = Fn.optional(disputeGameFinalityDelaySeconds);

/** The reads of the contracts and of the delays of a portal, to put among others. */
export const settings = (portal: Address.Address) => ({
  registry: registry().at(portal),
  factory: factory().at(portal),
  maturity: maturity().at(portal),
  finality: finality().at(portal),
});

/** All that was read of a portal. One of before version 4 did not answer some of it, and fails. */
export const answered = <A>(portal: Address.Address, read: Option.Option<A>) =>
  Effect.mapError(
    Effect.fromOption(read),
    () => new WithdrawalUnsupported({ reason: { _tag: "OldPortal", portal } }),
  );

/** The type of game that is trusted now, and how many games the list has. */
export const gamesOf = ({
  registry,
  factory,
}: {
  readonly registry: Address.Address;
  readonly factory: Address.Address;
}) =>
  all({
    gameType: Games.Registry(registry).respectedGameType(),
    count: Games.Factory(factory).gameCount(),
  });
