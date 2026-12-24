/**
 * The games a withdrawal can be proved with: those the portal trusts, whose claim is of a state
 * of the L2 the withdrawal is in.
 *
 * ```text
 * the latest games          Factory.findLatestGames, then what each one is about. One about a
 *                           time that is still to come is no claim of anything: left out
 *   none is late enough     → none, and when one should be, from their pace
 *   every one is            an older game may be settled sooner. Looked for only when it is the
 *                           game that is waited for, and not the age of the proof: the first
 *                           game made after the withdrawal, in the list of all games
 * how each goes             Registry and Game, for the oldest ones and the newest ones
 *                           → the sound ones, the one that lets it end first in front
 *   none of them is sound   those in between are read too, before saying that there is none
 * ```
 */
import { Effect } from "effect";
import type * as Address from "../../primitives/Address.ts";
import type { Game, Withdrawal } from "../Withdrawal.ts";
import * as Games from "./games.ts";
import { at, latest } from "./moments.ts";

/** The portal, as it was read: its contracts, its delays and the time there, in Unix seconds. */
export interface Portal {
  readonly registry: Address.Address;
  readonly factory: Address.Address;
  /** The type of game it trusts now. */
  readonly gameType: number;
  /** How long after a proof its withdrawal can be finalised. */
  readonly maturity: bigint;
  /** How long after a game is settled a withdrawal can be finalised with it. */
  readonly finality: bigint;
  readonly now: bigint;
}

/**
 * The first second a withdrawal can be finalised, proved at `provenAt` with a game that goes
 * this way. Both delays have to be past, and the portal wants a second more. None when the game
 * does not say when it is settled.
 */
export const finalizableAt = (
  { maturity, finality, now }: Portal,
  { resolvedAt, resolvesAt }: Games.Course,
  provenAt: bigint,
): bigint | undefined => {
  // one that should be settled and is not can be at any time from now on
  const settled = resolvedAt ?? (resolvesAt === undefined ? undefined : latest(resolvesAt, now));
  return settled === undefined ? undefined : latest(provenAt + maturity, settled + finality) + 1n;
};

/** Sorts moments, the soonest first and the unknown ones last. */
export const soonest = (a: bigint | undefined, b: bigint | undefined): number =>
  a === b ? 0 : b === undefined ? -1 : a === undefined ? 1 : a < b ? -1 : 1;

/** A game of the list of the factory, and what it is about: a block or a time. */
interface Listed {
  readonly index: bigint;
  readonly address: Address.Address;
  readonly createdAt: bigint;
  readonly root: `0x${string}`;
  readonly sequence: bigint;
}

/** How many games of the list are read at once. */
const PAGE = 20n;

/** How many games are given at most, and how many of each end of a page are looked at. */
const GIVEN = 5;

/** The games of the trusted type from `start` down, the newest first. */
const page = Effect.fnUntraced(function* ({ factory, gameType }: Portal, start: bigint) {
  const found = yield* Games.Factory(factory).findLatestGames(gameType, start, PAGE);
  return yield* Effect.forEach(
    found,
    ({ index, metadata, timestamp, rootClaim }) => {
      const address = Games.addressOf(metadata);
      return Effect.map(Games.Game(address).l2SequenceNumber(), (sequence): Listed => ({
        index,
        address,
        createdAt: timestamp,
        root: rootClaim,
        sequence,
      }));
    },
    { concurrency: "unbounded" },
  );
});

/** How many games of the list are looked at together in a search. */
const POINTS = 16n;

/** The index of the first game made at a time or after it. The list is in the order of time. */
const firstSince = Effect.fnUntraced(function* (
  factory: Address.Address,
  count: bigint,
  time: bigint,
) {
  let low = 0n;
  let high = count;
  while (low < high) {
    const step = (high - low) / POINTS + 1n;
    const points: Array<bigint> = [];
    for (let point = low; point < high; point += step) points.push(point);
    const games = yield* Effect.forEach(
      points,
      (point) => Games.Factory(factory).gameAtIndex(point),
      { concurrency: "unbounded" },
    );
    const after = games.findIndex(({ timestamp }) => timestamp >= time);
    const before = after === -1 ? points.length - 1 : after - 1;
    if (after !== -1) high = points[after]!;
    if (before >= 0) low = points[before]! + 1n;
    else low = high;
  }
  return low;
});

/** When a game late enough should be made, from the pace of the ones there are. */
const expected = (games: ReadonlyArray<Listed>, target: bigint, now: bigint) => {
  const newest = games[0];
  const oldest = games.at(-1);
  if (newest === undefined || oldest === undefined) return undefined;
  const covered = newest.sequence - oldest.sequence;
  if (covered <= 0n) return undefined;
  // rounded up: a game has to be past the withdrawal
  const elapsed = newest.createdAt - oldest.createdAt;
  const step = covered / BigInt(games.length - 1) || 1n;
  const needed = (target - newest.sequence + step - 1n) / step;
  const moment = newest.createdAt + (needed * elapsed) / BigInt(games.length - 1);
  return moment > now ? moment : undefined;
};

/** Whether a game is at one of the two ends of a list. */
const isEnd = (_: unknown, index: number, list: ReadonlyArray<unknown>): boolean =>
  index < GIVEN - 1 || index >= list.length - (GIVEN - 1);

/** A sound game, with the first second a withdrawal proved now with it could be finalised. */
interface Sound extends Listed {
  readonly moment: bigint | undefined;
}

/** The sound games of a list, each with the root it claims for one chain. */
const soundOf = Effect.fnUntraced(function* (
  portal: Portal,
  chainId: number,
  listed: ReadonlyArray<Listed>,
) {
  const read = yield* Effect.forEach(
    listed,
    (game) =>
      Effect.all(
        {
          course: Games.course(portal.registry, game.address),
          root: Games.isSuper(portal.gameType)
            ? Games.rootOf(game.address, chainId)
            : Effect.succeed(game.root),
          game: Effect.succeed(game),
        },
        { concurrency: "unbounded" },
      ),
    { concurrency: "unbounded" },
  );
  return read.flatMap(({ game, course, root }): ReadonlyArray<Sound> =>
    course.sound && root !== undefined
      ? [{ ...game, root, moment: finalizableAt(portal, course, portal.now) }]
      : [],
  );
});

/** The sound games at the ends of a list or, when they have none, the others. */
const atEnds = Effect.fnUntraced(function* (
  portal: Portal,
  chainId: number,
  listed: ReadonlyArray<Listed>,
) {
  const sound = yield* soundOf(portal, chainId, listed.filter(isEnd));
  if (sound.length > 0) return sound;
  return yield* soundOf(
    portal,
    chainId,
    listed.filter((...place) => !isEnd(...place)),
  );
});

/** What the games say of a withdrawal: those it can be proved with, or when there should be one. */
export interface Found {
  readonly games: ReadonlyArray<Game>;
  readonly until: bigint | undefined;
}

/** The games a withdrawal can be proved with, the one that lets it end first in front. */
export const candidates = Effect.fnUntraced(function* (
  { chainId, blockNumber, timestamp }: Withdrawal,
  portal: Portal,
) {
  const { factory, gameType, now, maturity } = portal;
  const isSuper = Games.isSuper(gameType);
  const target = isSuper ? timestamp : blockNumber;
  /** The games that can be true: anyone can make one about a time that is still to come. */
  const past = (games: ReadonlyArray<Listed>) =>
    isSuper ? games.filter(({ sequence }) => sequence <= now) : games;
  const lateEnough = (games: ReadonlyArray<Listed>) =>
    games.filter(({ sequence }) => sequence >= target);

  const count = yield* Games.Factory(factory).gameCount();
  const latestGames = count === 0n ? [] : yield* page(portal, count - 1n);
  const recent = past(latestGames);
  const covering = lateEnough(recent);
  if (covering.length === 0) {
    const none: Found = { games: [], until: expected(recent, target, now) };
    return none;
  }
  const sound = [...(yield* atEnds(portal, chainId, covering))];
  const newest = sound[0];

  // The oldest game of a full page is late enough: there may be older ones, settled sooner. They
  // are of use only when the game is what is waited for: the age of the proof is the same with any.
  const proofDecides = sound.some(({ moment }) => moment === now + maturity + 1n);
  const mayBeOlder = latestGames.length === Number(PAGE) && covering.at(-1) === recent.at(-1);
  if (mayBeOlder && !proofDecides) {
    const last = (yield* firstSince(factory, count, timestamp)) + PAGE - 1n;
    const older = lateEnough(past(yield* page(portal, last < count ? last : count - 1n)));
    const known = new Set(covering.map(({ index }) => index));
    const others = older.filter(({ index }) => !known.has(index));
    sound.push(...(yield* atEnds(portal, chainId, others)));
  }

  sound.sort((a, b) => soonest(a.moment, b.moment) || Number(b.index - a.index));
  const given = sound.slice(0, GIVEN);
  // the newest is always there: a node that keeps little of the past has the state it is about
  if (newest !== undefined && !given.includes(newest)) given[GIVEN - 1] = newest;
  const found: Found = {
    games: given.map(({ index, address, root, sequence, moment }): Game => ({
      index,
      address,
      type: gameType,
      root,
      at: isSuper
        ? { _tag: "Timestamp", timestamp: sequence }
        : { _tag: "Block", number: sequence },
      ...(moment !== undefined && { finalizableAt: at(moment) }),
    })),
    until: undefined,
  };
  return found;
});
