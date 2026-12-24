/**
 * Dispute games, as withdrawals need them. A game holds a claim: the state of the L2 at a block
 * or, for the games that cover several chains at once, at a time. The factory lists the games,
 * and the AnchorStateRegistry says which ones the portal trusts.
 */
import { Effect, Option } from "effect";
import { array } from "../../abi/types/array.ts";
import { bool } from "../../abi/types/elementary.ts";
import { bytes32 } from "../../abi/types/fixedBytes.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import { uint32, uint64, uint8, uint256 } from "../../abi/types/integers.ts";
import { struct } from "../../abi/types/struct.ts";
import { all } from "../../call/all.ts";
import * as Contract from "../../contract/Contract.ts";
import * as Fn from "../../contract/Fn.ts";
import type { _ } from "../../internal/names.ts";
import type * as Address from "../../primitives/Address.ts";
import { isNever } from "./moments.ts";

/** A game as `findLatestGames` lists it. `metadata` packs its type, its time and its address. */
const found = struct({
  index: uint256,
  metadata: bytes32,
  timestamp: uint64,
  rootClaim: bytes32,
  extraData: bytes,
});

export const Factory = Contract.make({
  gameCount: Fn.view()("gameCount", { inputs: [], output: uint256 }),
  gameAtIndex: Fn.view<[index: _]>()("gameAtIndex", {
    inputs: [uint256],
    outputs: { gameType: uint32, timestamp: uint64, proxy: address },
  }),
  findLatestGames: Fn.view<[gameType: _, start: _, count: _]>()("findLatestGames", {
    inputs: [uint32, uint256, uint256],
    output: array(found),
  }),
});

const trust = <const Name extends string>(name: Name) =>
  Fn.view<[game: _]>()(name, { inputs: [address], output: bool });

export const Registry = Contract.make({
  respectedGameType: Fn.view()("respectedGameType", { inputs: [], output: uint32 }),
  isGameRegistered: trust("isGameRegistered"),
  isGameBlacklisted: trust("isGameBlacklisted"),
  isGameRetired: trust("isGameRetired"),
  isGameRespected: trust("isGameRespected"),
});

/** A function some kinds of game have, and others do not. */
const sometimes = <const Name extends string>(name: Name) =>
  Fn.optional(Fn.view()(name, { inputs: [], output: uint64 }));

const Contracts = Contract.make({
  l2SequenceNumber: Fn.view()("l2SequenceNumber", { inputs: [], output: uint256 }),
  rootClaim: Fn.view()("rootClaim", { inputs: [], output: bytes32 }),
  rootClaimByChainId: Fn.view<[chainId: _]>()("rootClaimByChainId", {
    inputs: [uint256],
    output: bytes32,
  }),
  createdAt: Fn.view()("createdAt", { inputs: [], output: uint64 }),
  resolvedAt: Fn.view()("resolvedAt", { inputs: [], output: uint64 }),
  status: Fn.view()("status", { inputs: [], output: uint8 }),
  // the games of Base say when they end
  expectedResolution: sometimes("expectedResolution"),
  // the others end once this has passed with nobody against the claim
  maxClockDuration: sometimes("maxClockDuration"),
  claimDataLen: Fn.optional(Fn.view()("claimDataLen", { inputs: [], output: uint256 })),
});

export { Contracts as Game };

/** The status of a game whose claim was proved false. */
const CHALLENGER_WINS = 1;

/**
 * The types of game whose claim covers several chains at a time, each with a root of its own:
 * the ones the portal reads that way.
 */
const SUPER = new Set([4, 5, 7, 9, 10]);

/** Whether a game of this type is about a time, and not about a block. */
export const isSuper = (gameType: number): boolean => SUPER.has(gameType);

/** The address of a game, the last 20 bytes of what the factory packs. */
export const addressOf = (metadata: string): Address.Address =>
  `0x${metadata.slice(-40)}` as Address.Address;

/** How a game goes. */
export interface Course {
  /** Whether the portal takes a withdrawal proved with it: trusted, and not proved false. */
  readonly sound: boolean;
  /** When it was settled, in Unix seconds. None while it is open. */
  readonly resolvedAt: bigint | undefined;
  /** When it is settled if nobody disputes it from now on. None when it does not say. */
  readonly resolvesAt: bigint | undefined;
}

/** How a game goes, read together with whatever else is read then. */
export const course = Effect.fnUntraced(function* (
  registry: Address.Address,
  proxy: Address.Address,
) {
  const game = Contracts(proxy);
  const trusted = Registry(registry);
  const said = yield* all({
    registered: trusted.isGameRegistered(proxy),
    blacklisted: trusted.isGameBlacklisted(proxy),
    retired: trusted.isGameRetired(proxy),
    respected: trusted.isGameRespected(proxy),
    status: game.status(),
    createdAt: game.createdAt(),
    resolvedAt: game.resolvedAt(),
    expected: game.expectedResolution(),
    clock: game.maxClockDuration(),
    claims: game.claimDataLen(),
  });
  const undisputed = Option.getOrElse(said.claims, () => 1n) <= 1n;
  const resolvesAt = Option.orElse(said.expected, () =>
    Option.map(said.clock, (clock) => said.createdAt + clock),
  ).pipe(Option.filter((seconds) => undisputed && !isNever(seconds)));
  const course: Course = {
    sound:
      said.registered &&
      !said.blacklisted &&
      !said.retired &&
      said.respected &&
      said.status !== CHALLENGER_WINS,
    resolvedAt: said.resolvedAt === 0n ? undefined : said.resolvedAt,
    resolvesAt: Option.getOrUndefined(resolvesAt),
  };
  return course;
});
