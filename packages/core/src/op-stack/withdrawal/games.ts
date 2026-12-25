/**
 * Dispute games, as withdrawals need them. A game holds a claim: the state of the L2 at a block
 * or, for the games that cover several chains at once, at a time. The factory lists the games,
 * and the AnchorStateRegistry says which ones the portal trusts.
 */
import { Effect, Option, Result } from "effect";
import { array } from "../../abi/types/array.ts";
import { bool } from "../../abi/types/elementary.ts";
import { bytes32 } from "../../abi/types/fixedBytes.ts";
import { address, bytes } from "../../abi/types/hex.ts";
import { uint32, uint64, uint8, uint256 } from "../../abi/types/integers.ts";
import { struct } from "../../abi/types/struct.ts";
import { all } from "../../call/all.ts";
import type * as Call from "../../call/Call.ts";
import * as Contract from "../../contract/Contract.ts";
import * as Fn from "../../contract/Fn.ts";
import type { _ } from "../../internal/names.ts";
import type * as Address from "../../primitives/Address.ts";
import type * as Hash from "../../primitives/Hash.ts";
import type { Error, Transport } from "../../transport/service.ts";
import { isNever } from "./moments.ts";

/** A game as `findLatestGames` lists it. `metadata` packs its type, its time and its address. */
const found = struct({
  index: uint256,
  metadata: bytes32,
  timestamp: uint64,
  rootClaim: bytes32,
  extraData: bytes,
});

/** The list of the games. */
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
  // what is said against a claim: the moves of a dispute, the first being the claim itself, or
  // the place a game of Base was challenged at, 0 when it was not
  claimDataLen: Fn.optional(Fn.view()("claimDataLen", { inputs: [], output: uint256 })),
  counteredByIntermediateRootIndexPlusOne: Fn.optional(
    Fn.view()("counteredByIntermediateRootIndexPlusOne", { inputs: [], output: uint256 }),
  ),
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

/** A game of the list of the factory. */
export interface Listed {
  readonly index: bigint;
  readonly address: Address.Address;
  readonly type: number;
  /** When it was made, in Unix seconds. The list is in this order. */
  readonly createdAt: bigint;
}

/** The games of the list from `start` down, whatever their type: `count` of them at most. */
export const listed = (
  factory: Address.Address,
  start: bigint,
  count: number,
): Effect.Effect<ReadonlyArray<Listed>, Call.Error, Call.Reader | Transport> =>
  Effect.forEach(
    Array.from({ length: Math.min(count, Number(start) + 1) }, (_, back) => start - BigInt(back)),
    (index) =>
      Effect.map(
        Factory(factory).gameAtIndex(index),
        ({ gameType: type, timestamp: createdAt, proxy: address }) => ({
          index,
          address,
          type,
          createdAt,
        }),
      ),
    { concurrency: "unbounded" },
  );

/**
 * The games of one type from `start` down, `count` of them at most. The factory goes through its
 * list to find them, which takes more gas than a node gives when they are far: only for a list
 * whose end has none.
 */
export const latestOf = (
  factory: Address.Address,
  type: number,
  start: bigint,
  count: number,
): Effect.Effect<ReadonlyArray<Listed>, Call.Error, Call.Reader | Transport> =>
  Effect.map(Factory(factory).findLatestGames(type, start, BigInt(count)), (games) =>
    games.map(({ index, metadata, timestamp: createdAt }) => ({
      index,
      // the last 20 bytes of what is packed
      address: `0x${metadata.slice(-40)}` as Address.Address,
      type,
      createdAt,
    })),
  );

/** How a game goes. */
export interface Course {
  /** Whether the portal takes a withdrawal proved with it: trusted, and not proved false. */
  readonly sound: boolean;
  /** When it was settled, in Unix seconds. None while it is open. */
  readonly resolvedAt: bigint | undefined;
  /** When it is settled if nobody disputes it from now on. None when it does not say. */
  readonly resolvesAt: bigint | undefined;
}

/** A game that is not one the portal takes: whatever it says of its end counts for nothing. */
const UNSOUND: Course = { sound: false, resolvedAt: undefined, resolvesAt: undefined };

/** What a function some games have answered, none when it reverted. */
const answered = <A>(read: Result.Result<Option.Option<A>, unknown>): Option.Option<A> =>
  Option.flatten(Result.getSuccess(read));

/**
 * How a game goes, read together with whatever else is read then. A read that reverts says the
 * game is not sound, as `checkWithdrawal` would: the games of before version 4 of the portal do
 * not say whether their type was trusted. Only a failure of the node is one here.
 */
export const course = Effect.fnUntraced(function* (
  registry: Address.Address,
  proxy: Address.Address,
) {
  const game = Contracts(proxy);
  const trusted = Registry(registry);
  const [registered, blacklisted, retired, respected, status, created, resolved, ...some] =
    yield* all(
      [
        trusted.isGameRegistered(proxy),
        trusted.isGameBlacklisted(proxy),
        trusted.isGameRetired(proxy),
        trusted.isGameRespected(proxy),
        game.status(),
        game.createdAt(),
        game.resolvedAt(),
        game.expectedResolution(),
        game.maxClockDuration(),
        game.claimDataLen(),
        game.counteredByIntermediateRootIndexPlusOne(),
      ],
      { mode: "result" },
    );
  const read = Result.all({
    registered,
    blacklisted,
    retired,
    respected,
    status,
    created,
    resolved,
  });
  if (Result.isFailure(read)) return UNSOUND;
  const said = read.success;
  const [expected, clock, claims, countered] = some;
  const disputed =
    Option.getOrElse(answered(claims), () => 1n) > 1n ||
    Option.getOrElse(answered(countered), () => 0n) > 0n;
  const resolvesAt = Option.orElse(answered(expected), () =>
    Option.map(answered(clock), (seconds) => said.created + seconds),
  ).pipe(Option.filter((seconds) => !disputed && !isNever(seconds)));
  const course: Course = {
    sound:
      said.registered &&
      !said.blacklisted &&
      !said.retired &&
      said.respected &&
      said.status !== CHALLENGER_WINS,
    resolvedAt: said.resolved === 0n ? undefined : said.resolved,
    resolvesAt: Option.getOrUndefined(resolvesAt),
  };
  return course;
});

/**
 * The root a game that covers several chains claims for one of them. None when the chain is not
 * among them: nothing obliges whoever makes a game to put every chain in it.
 */
export const rootOf = (
  proxy: Address.Address,
  chainId: number,
): Effect.Effect<Hash.Hash | undefined, Error, Call.Reader | Transport> =>
  Effect.map(
    all([Contracts(proxy).rootClaimByChainId(BigInt(chainId))], { mode: "result" }),
    ([root]) => Result.getOrUndefined(root),
  );
