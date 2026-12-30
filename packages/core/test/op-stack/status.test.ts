import { assert, describe, it } from "@effect/vitest";
import { DateTime, Duration, Effect, Stream } from "effect";
import { TestClock } from "effect/testing";
import { encodeFunctionData, keccak256, parseAbi } from "viem";
import { optimism, unichain } from "../../src/chains.ts";
import type { Hash } from "../../src/index.ts";
import { Withdrawal } from "../../src/op-stack.ts";
import * as L1 from "./l1.ts";

const { account, DAY, HOUR, NOW } = L1;

// The rules of the portal a recorded block does not show, on contracts a test writes.

/** A withdrawal of OP Mainnet, started two hours ago. */
const withdrawal: Withdrawal.Withdrawal = {
  chainId: optimism.id,
  sourceId: 1,
  portal: optimism.opStack.portal,
  transactionHash: `0x${"aa".repeat(32)}` as Hash.Hash,
  blockNumber: 1_000n,
  timestamp: NOW - 2n * HOUR,
  nonce: 1n,
  sender: account(1),
  target: account(1),
  value: 1n,
  gasLimit: 100_000n,
  data: "0x",
  hash: `0x${"bb".repeat(32)}` as Hash.Hash,
};

/** The time of the block every read is made in, unless a test moves it. */
const READ_AT = DateTime.makeUnsafe(Number(NOW) * 1000);

/** The kind of game OP Mainnet trusts, which is about a time, and the kind of Base, about a block. */
const SUPER = 9;
const BASE = 621;

const seconds = (moment: DateTime.Utc | undefined) =>
  moment === undefined ? undefined : BigInt(DateTime.toEpochMillis(moment)) / 1000n;

/** The places in the list of the games a status gives, in its order. */
const placesOf = (status: Withdrawal.Status) => {
  assert(status._tag === "ReadyToProve", status._tag);
  return status.games.map(({ index }) => Number(index));
};

const waitOf = (status: Withdrawal.Status) => {
  assert(status._tag === "ChallengePeriod", status._tag);
  return { by: status.proof.submitter, until: seconds(status.until), resolved: status.resolved };
};

describe("a game is one to prove with", () => {
  const cases: ReadonlyArray<readonly [name: string, game: L1.Game]> = [
    ["of a type that was not trusted when it was made", { respected: false }],
    ["made before the last retirement", { retired: true }],
    ["that another factory made", { registered: false }],
    ["the guardian blacklisted", { blacklisted: true }],
    ["whose claim was proved false", { status: 1 }],
    ["too old to say whether its type was trusted", { respected: "reverts" }],
  ];

  it.effect.each(cases)("not one %s", ([, game]) =>
    Effect.gen(function* () {
      // alone, there is none to prove with, and beside a sound one, it is left out
      const alone = yield* L1.make({ type: SUPER, games: [game], proofs: [] }).status(withdrawal);
      assert.strictEqual(alone._tag, "WaitingToProve");
      const both = L1.make({ type: SUPER, games: [{}, game], proofs: [] });
      assert.deepStrictEqual(placesOf(yield* both.status(withdrawal)), [0]);
    }),
  );

  it.effect.each(cases)("and a proof made with it does not count: %s", ([, game]) =>
    Effect.gen(function* () {
      const proofs = [{ by: account(1), game: 0, at: NOW - HOUR }];
      const l1 = L1.make({ type: SUPER, games: [game, {}], proofs });
      assert.deepStrictEqual(placesOf(yield* l1.status(withdrawal)), [1]);
    }),
  );

  it.effect("each type that covers several chains is about a time, and the others a block", () =>
    Effect.gen(function* () {
      for (const type of [4, 5, 7, 9, 10]) {
        // the time of the withdrawal, which is far past its block
        const l1 = L1.make({ type, games: [{ sequence: withdrawal.timestamp }], proofs: [] });
        const status = yield* l1.status(withdrawal);
        assert(status._tag === "ReadyToProve", `type ${type}`);
        const [{ at, root }] = status.games;
        assert.deepStrictEqual(at, { _tag: "Timestamp", timestamp: withdrawal.timestamp });
        assert.strictEqual(root, L1.rootOf(optimism.id));
        const early = L1.make({
          type,
          games: [{ sequence: withdrawal.timestamp - 1n }],
          proofs: [],
        });
        assert.strictEqual((yield* early.status(withdrawal))._tag, "WaitingToProve");
      }
      for (const type of [0, 1, 6, 8, BASE]) {
        const l1 = L1.make({ type, games: [{ sequence: withdrawal.blockNumber }], proofs: [] });
        const status = yield* l1.status(withdrawal);
        assert(status._tag === "ReadyToProve", `type ${type}`);
        assert.deepStrictEqual(status.games[0].at, { _tag: "Block", number: 1_000n });
      }
    }),
  );

  it.effect("not one that covers other chains, which fails nobody else", () =>
    Effect.gen(function* () {
      const games = [{ chains: [optimism.id, unichain.id] }, { chains: [optimism.id] }];
      const l1 = L1.make({ type: SUPER, games, proofs: [] });
      const onUnichain = { ...withdrawal, chainId: unichain.id };
      assert.deepStrictEqual(placesOf(yield* l1.status(onUnichain)), [0]);
      assert.deepStrictEqual(placesOf(yield* l1.status(withdrawal)), [1, 0]);
    }),
  );

  it.effect("not one about a time that is still to come, nor does it hide the wait", () =>
    Effect.gen(function* () {
      const late = { ...withdrawal, timestamp: NOW - 60n };
      // one an hour, each about half an hour before it is made
      const games = [4n, 3n, 2n, 1n].map((ago) => ({
        createdAt: NOW - ago * HOUR,
        sequence: NOW - ago * HOUR - HOUR / 2n,
      }));
      const lie = { sequence: 2_100_000_000n };
      const honest = yield* L1.make({ type: SUPER, games, proofs: [] }).status(late);
      const lied = yield* L1.make({ type: SUPER, games: [...games, lie], proofs: [] }).status(late);
      assert(honest._tag === "WaitingToProve");
      assert.strictEqual(seconds(honest.until), NOW + HOUR);
      assert.deepStrictEqual(lied, honest);
      // one about now is about the past already
      const now = L1.make({ type: SUPER, games: [{ sequence: NOW }], proofs: [] });
      assert.deepStrictEqual(placesOf(yield* now.status(late)), [0]);
    }),
  );

  it.effect("one of the type before too, by the measure of its own type", () =>
    Effect.gen(function* () {
      // a chain that moved from games about a block to games about a time, a day ago
      const old = (sequence: bigint): L1.Game => ({ type: BASE, createdAt: NOW - DAY, sequence });
      const early = { sequence: withdrawal.timestamp - 1n };
      const games = [old(999n), old(1_000n), early, {}];
      const status = yield* L1.make({ type: SUPER, games, proofs: [] }).status(withdrawal);
      assert(status._tag === "ReadyToProve", status._tag);
      const given = status.games.map(({ index, type, at, root }) => ({ index, type, at, root }));
      assert.deepStrictEqual(given, [
        {
          index: 3n,
          type: SUPER,
          at: { _tag: "Timestamp", timestamp: NOW - HOUR },
          root: L1.rootOf(optimism.id),
        },
        { index: 1n, type: BASE, at: { _tag: "Block", number: 1_000n }, root: L1.rootOf(0) },
      ]);
    }),
  );

  it.effect("the wait for one is told from the pace of the type that is trusted now", () =>
    Effect.gen(function* () {
      const late = { ...withdrawal, timestamp: NOW - 60n, blockNumber: 10n ** 9n };
      const games = [4n, 3n, 2n, 1n].flatMap((ago): ReadonlyArray<L1.Game> => [
        { createdAt: NOW - ago * HOUR, sequence: NOW - ago * HOUR - HOUR / 2n },
        { type: BASE, createdAt: NOW - ago * HOUR, sequence: 1_000n - ago },
      ]);
      const status = yield* L1.make({ type: SUPER, games, proofs: [] }).status(late);
      assert(status._tag === "WaitingToProve");
      assert.strictEqual(seconds(status.until), NOW + HOUR);
    }),
  );

  it.effect("nor does a portal with no game at all fail: the withdrawal waits for one", () =>
    Effect.gen(function* () {
      const status = yield* L1.make({ type: SUPER, games: [], proofs: [] }).status(withdrawal);
      assert(status._tag === "WaitingToProve", status._tag);
      assert.isUndefined(status.until);
    }),
  );

  it.effect("not one that does not say what it is about, which fails nobody else", () =>
    Effect.gen(function* () {
      const games = [{}, { sequence: "reverts" as const }];
      const l1 = L1.make({ type: SUPER, games, proofs: [] });
      assert.deepStrictEqual(placesOf(yield* l1.status(withdrawal)), [0]);
    }),
  );

  it.effect("one between the two ends of the list, when no other is sound", () =>
    Effect.gen(function* () {
      const games = Array.from({ length: 12 }, (_, index) => ({ blacklisted: index !== 5 }));
      const l1 = L1.make({ type: SUPER, games, proofs: [] });
      assert.deepStrictEqual(placesOf(yield* l1.status(withdrawal)), [5]);
      const none = games.map(() => ({ blacklisted: true }));
      const blocked = L1.make({ type: SUPER, games: none, proofs: [] });
      assert.deepStrictEqual(yield* blocked.status(withdrawal), {
        _tag: "WaitingToProve",
        readAt: READ_AT,
      });
    }),
  );

  it.effect("though a stranger fills the end of the list with games nobody trusts", () =>
    Effect.gen(function* () {
      const stranger = { type: 0, respected: false, sequence: 5_000n };
      const made = (ago: bigint): L1.Game => ({
        createdAt: NOW - ago * HOUR,
        sequence: NOW - ago * HOUR - 60n,
      });
      const trusted = [30n, 5n, 4n, 3n, 2n, 1n].map(made);
      const ask = (games: ReadonlyArray<L1.Game>, of = withdrawal) =>
        L1.make({ type: SUPER, games, proofs: [] }).status(of);
      // the withdrawal is of two hours ago: only the last trusted game covers it
      for (const strangers of [1, 19, 20, 60]) {
        const games = [...trusted, ...Array.from({ length: strangers }, () => stranger)];
        assert.deepStrictEqual(placesOf(yield* ask(games)), [5], `${strangers}`);
        // and the pace is that of the trusted ones
        const late = { ...withdrawal, timestamp: NOW - 60n };
        const waiting = yield* ask(games, late);
        assert.deepStrictEqual(waiting, yield* ask(trusted, late), `${strangers}`);
        assert(waiting._tag === "WaitingToProve");
        assert.isDefined(waiting.until);
      }
    }),
  );

  it.effect("the newest and the oldest of those that are trusted, between two types", () =>
    Effect.gen(function* () {
      // one of the other type after each, and four after the last
      const games = Array.from({ length: 20 }, (_, index): L1.Game => ({
        createdAt: NOW - BigInt(100 - 4 * index) * 60n,
        ...(index % 5 !== 0 && { type: 0, respected: false, sequence: 5_000n }),
      }));
      const l1 = L1.make({ type: SUPER, games, proofs: [] });
      const places = placesOf(yield* l1.status(withdrawal));
      assert.sameMembers(places, [0, 5, 10, 15]);
    }),
  );

  it.effect("no older one when the oldest that was read is of before the withdrawal", () =>
    Effect.gen(function* () {
      const games = Array.from({ length: 60 }, (_, index) => ({
        createdAt: NOW - BigInt(60 - index) * HOUR,
        sequence: NOW - BigInt(60 - index) * HOUR - HOUR,
        clock: 60n * DAY,
      }));
      const at = (ago: bigint) => ({ ...withdrawal, timestamp: NOW - ago * HOUR });
      // the oldest of the twenty is made after this one, and is about a time before it
      const recent = L1.make({ type: SUPER, games, proofs: [] });
      yield* recent.status({ ...withdrawal, timestamp: NOW - 20n * HOUR - HOUR / 2n });
      assert.strictEqual(recent.requests(), 5);
      const old = L1.make({ type: SUPER, games, proofs: [] });
      assert.strictEqual(placesOf(yield* old.status(at(50n)))[0], 11);
      assert.isAbove(old.requests(), 5);
    }),
  );

  it.effect("an older one that ends sooner, though the newest of the list lies", () =>
    Effect.gen(function* () {
      const games = Array.from({ length: 60 }, (_, index) => ({
        createdAt: NOW - BigInt(60 - index) * DAY,
        sequence: NOW - BigInt(60 - index) * DAY - HOUR,
        clock: 60n * DAY,
      }));
      const old = { ...withdrawal, timestamp: NOW - 50n * DAY };
      const l1 = L1.make({ type: SUPER, games: [...games, { sequence: NOW + DAY }], proofs: [] });
      // the first game made after it is in front, and the newest true one is last
      const places = placesOf(yield* l1.status(old));
      assert.strictEqual(places[0], 11);
      assert.strictEqual(places.at(-1), 59);
    }),
  );
});

describe("the end of a game", () => {
  const until = (game: L1.Game) =>
    Effect.gen(function* () {
      const type = game.expected === undefined ? SUPER : BASE;
      const proofs = [{ by: account(1), game: 0, at: NOW - 6n * DAY }];
      return waitOf(yield* L1.make({ type, games: [game], proofs }).status(withdrawal)).until;
    });

  it.effect("is said while nobody is against its claim, and not during a dispute", () =>
    Effect.gen(function* () {
      // the clock, then the delay after a game, and a second more
      assert.strictEqual(yield* until({ moves: 1n }), NOW - HOUR + 2n * 84n * HOUR + 1n);
      assert.isUndefined(yield* until({ moves: 2n }));
      const expected = NOW + 5n * DAY;
      const challenged = { expected, countered: 1n };
      assert.strictEqual(yield* until({ expected }), expected + 84n * HOUR + 1n);
      assert.strictEqual(yield* until({ expected, countered: 0n }), expected + 84n * HOUR + 1n);
      assert.isUndefined(yield* until(challenged));
      // settled, it has a date again
      const resolvedAt = NOW - HOUR;
      assert.strictEqual(
        yield* until({ ...challenged, status: 2, resolvedAt }),
        resolvedAt + 84n * HOUR + 1n,
      );
    }),
  );

  it.effect("is not said by a game that answers with the last number there is, for never", () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* until({ expected: 2n ** 64n - 1n }));
    }),
  );

  it.effect("puts one that is disputed after all the others", () =>
    Effect.gen(function* () {
      const expected = NOW + 5n * DAY;
      const games = [
        { sequence: 2_000n, expected: expected + DAY },
        { sequence: 2_000n, expected, countered: 1n },
        { sequence: 2_000n, expected: expected + 2n * DAY },
      ];
      const status = yield* L1.make({ type: BASE, games, proofs: [] }).status(withdrawal);
      assert.deepStrictEqual(placesOf(status), [0, 2, 1]);
      assert(status._tag === "ReadyToProve");
      assert.notProperty(status.games[2], "finalizableAt");
    }),
  );
});

describe("the proofs", () => {
  /** Settled long ago: a proof of eight days is one the portal takes. */
  const settled: L1.Game = { createdAt: NOW - 9n * DAY, status: 2, resolvedAt: NOW - 5n * DAY };

  it.effect("are all looked at: an account that proves again hides nobody", () =>
    Effect.gen(function* () {
      const alice = { by: account(1), game: 0, at: NOW - 8n * DAY };
      const bob = { by: account(2), game: 1, at: NOW - HOUR };
      const proofs = [bob, alice, ...Array.from({ length: 249 }, () => bob)];
      const l1 = L1.make({ type: SUPER, games: [settled, {}], proofs });
      const status = yield* l1.status(withdrawal);
      assert(status._tag === "ReadyToFinalize", status._tag);
      assert.strictEqual(status.proof.submitter, account(1));
      // each account once
      assert.strictEqual(l1.asked.filter((name) => name === "proofSubmitters").length, 251);
      assert.strictEqual(l1.asked.filter((name) => name === "provenWithdrawals").length, 2);
    }),
  );

  it.effect("are used when the withdrawal is finalised between two reads: it is finalised", () =>
    Effect.gen(function* () {
      // the block that finalises it comes once its proof was read
      const l1: ReturnType<typeof L1.make> = L1.make({
        type: SUPER,
        games: [settled],
        proofs: [{ by: account(1), game: 0, at: NOW - 8n * DAY }],
        finalized: () => l1.asked.includes("provenWithdrawals"),
      });
      assert.deepStrictEqual(yield* l1.status(withdrawal), { _tag: "Finalized", readAt: READ_AT });
    }),
  );

  it.effect("are not said to be none by a node that is behind the one that counted them", () =>
    Effect.gen(function* () {
      // two nodes behind one address: the one that answers second has not seen the block yet
      const first = { by: account(1), game: 0, at: NOW - HOUR };
      const second = { by: account(2), game: 0, at: NOW };
      const behind = (at: number, before: L1.State["proofs"], after: L1.State["proofs"]) => {
        const l1: ReturnType<typeof L1.make> = L1.make({
          type: SUPER,
          games: [{}],
          get proofs() {
            return l1.requests() === at ? before : after;
          },
        });
        return l1;
      };
      for (const options of [undefined, { submitter: account(1) }]) {
        const status = behind(2, [], [first]).status(withdrawal, options);
        const failure = yield* Effect.flip(status);
        assert(failure._tag === "TransportError", failure._tag);
        assert.strictEqual(failure.reason._tag, "MalformedResponse");
        assert.include(failure.message, "behind");
      }
      // and for the proofs that are read after the first one
      const other = yield* Effect.flip(behind(3, [first], [first, second]).status(withdrawal));
      assert.strictEqual(other._tag, "TransportError");
      // one made between the two reads is no such thing
      const ahead = yield* behind(1, [], [first]).status(withdrawal, { submitter: account(1) });
      assert.strictEqual(ahead._tag, "ChallengePeriod");
    }),
  );

  it.effect("that were deleted are none, and their game is asked nothing", () =>
    Effect.gen(function* () {
      const deleted = { by: account(1), game: 0, at: NOW - 8n * DAY, deleted: true };
      const alone = L1.make({ type: SUPER, games: [{ status: 1 }, {}], proofs: [deleted] });
      assert.deepStrictEqual(placesOf(yield* alone.status(withdrawal)), [1]);
      // each game once, as one to prove with
      assert.strictEqual(alone.asked.filter((name) => name === "isGameRegistered").length, 2);
      const bob = { by: account(2), game: 1, at: NOW - HOUR };
      const both = L1.make({ type: SUPER, games: [{ status: 1 }, {}], proofs: [deleted, bob] });
      assert.strictEqual(waitOf(yield* both.status(withdrawal)).by, account(2));
    }),
  );

  it.effect("of one account alone count when it is named, and the others are not even listed", () =>
    Effect.gen(function* () {
      const mine = { by: account(1), game: 0, at: NOW - DAY };
      const stranger = { by: account(2), game: 0, at: NOW - 3n * DAY };
      // its game ends before either proof is old enough
      const games = [{ clock: HOUR }];
      const l1 = L1.make({ type: SUPER, games, proofs: [mine, stranger] });
      assert.strictEqual(waitOf(yield* l1.status(withdrawal)).by, account(2));

      const named = L1.make({ type: SUPER, games, proofs: [mine, stranger] });
      const status = waitOf(yield* named.status(withdrawal, { submitter: account(1) }));
      assert.deepStrictEqual(status, {
        by: account(1),
        until: NOW - DAY + 7n * DAY + 1n,
        resolved: false,
      });
      assert.strictEqual(named.asked.filter((name) => name === "proofSubmitters").length, 1);
      // one that made none has it to prove
      const other = yield* named.status(withdrawal, { submitter: account(3) });
      assert.strictEqual(other._tag, "ReadyToProve");
    }),
  );
});

describe("the requests of a status", () => {
  const settled: L1.Game = { status: 2, resolvedAt: NOW - 4n * DAY };
  const proof = (by: number, at: bigint) => ({ by: account(by), game: 0, at });
  const cases: ReadonlyArray<
    readonly [requests: number, status: Withdrawal.Status["_tag"], state: Partial<L1.State>]
  > = [
    [1, "Finalized", { finalized: () => true }],
    [2, "ReadyToFinalize", { games: [settled], proofs: [proof(1, NOW - 8n * DAY)] }],
    [3, "ChallengePeriod", { proofs: [proof(1, NOW - HOUR)] }],
    // a second account that proved it is one more
    [4, "ChallengePeriod", { proofs: [proof(1, NOW - HOUR), proof(2, NOW - HOUR)] }],
    [4, "WaitingToProve", { games: [{ sequence: withdrawal.timestamp - 1n }] }],
    [5, "ReadyToProve", {}],
  ];
  it.effect.each(cases)("%i: %s", ([requests, tag, state]) =>
    Effect.gen(function* () {
      const l1 = L1.make({ type: SUPER, games: [{}], proofs: [], ...state });
      assert.strictEqual((yield* l1.status(withdrawal))._tag, tag);
      assert.strictEqual(l1.requests(), requests);
    }),
  );
});

describe("a proof that fell with its claim", () => {
  const lost: L1.Game = { status: 1 };
  /** The proof a status says was refused, by its account and the place of its game. */
  const refusedOf = (status: Withdrawal.Status) => {
    assert(status._tag === "ReadyToProve" || status._tag === "WaitingToProve", status._tag);
    return status.refused;
  };

  it.effect("is said beside the games to prove it with again, and while there is none", () =>
    Effect.gen(function* () {
      const proofs = [{ by: account(1), game: 0, at: NOW - HOUR }];
      const ready = L1.make({ type: SUPER, games: [lost, {}], proofs });
      const waiting = L1.make({ type: SUPER, games: [lost], proofs });
      const refused = {
        submitter: account(1),
        game: ready.at(0),
        provenAt: DateTime.makeUnsafe(Number(NOW - HOUR) * 1000),
      };
      const again = yield* ready.status(withdrawal);
      assert.deepStrictEqual(placesOf(again), [1]);
      assert.deepStrictEqual(refusedOf(again), refused);
      const later = yield* waiting.status(withdrawal);
      assert.strictEqual(later._tag, "WaitingToProve");
      assert.deepStrictEqual(refusedOf(later), refused);
    }),
  );

  it.effect("is the latest one, or the one of the account that was named", () =>
    Effect.gen(function* () {
      const proofs = [
        { by: account(1), game: 0, at: NOW - 3n * HOUR },
        { by: account(2), game: 1, at: NOW - HOUR },
        { by: account(3), game: 0, at: NOW - 2n * HOUR },
      ];
      const l1 = L1.make({ type: SUPER, games: [lost, { blacklisted: true }, {}], proofs });
      assert.strictEqual(refusedOf(yield* l1.status(withdrawal))?.submitter, account(2));
      const named = yield* l1.status(withdrawal, { submitter: account(1) });
      assert.strictEqual(refusedOf(named)?.submitter, account(1));
      const other = yield* l1.status(withdrawal, { submitter: account(4) });
      assert.notProperty(other, "refused");
    }),
  );

  it.effect("is not said of one nobody proved, nor of a proof that was deleted", () =>
    Effect.gen(function* () {
      const proof = { by: account(1), game: 0, at: NOW - HOUR, deleted: true };
      for (const proofs of [[], [proof]]) {
        const status = yield* L1.make({ type: SUPER, games: [lost, {}], proofs }).status(
          withdrawal,
        );
        assert.notProperty(status, "refused");
      }
    }),
  );
});

describe("a withdrawal that is over", () => {
  const messenger = "0x4200000000000000000000000000000000000007" as Withdrawal.Withdrawal["sender"];
  // a call of `relayMessage`, as the messenger of the L2 writes it: the message is known by its hash
  const data = encodeFunctionData({
    abi: parseAbi(["function relayMessage(uint256, address, address, uint256, uint256, bytes)"]),
    args: [1n << 240n, account(2), account(3), 0n, 100_000n, "0x1234"],
  });
  const token = { ...withdrawal, sender: messenger, data };
  const HASH = keccak256(data);
  const over = (message: { readonly failed: boolean; readonly succeeded: boolean }) =>
    L1.make({
      type: SUPER,
      games: [],
      proofs: [],
      finalized: () => true,
      message: (hash) => {
        assert.strictEqual(hash, HASH);
        return message;
      },
    });
  const undelivered = { messageHash: HASH, messenger: account(1), data, gas: 100_000n };

  it.effect("says that its message failed, until it is run again", () =>
    Effect.gen(function* () {
      const failed = yield* over({ failed: true, succeeded: false }).status(token);
      assert.deepStrictEqual(failed as object, { _tag: "Finalized", readAt: READ_AT, undelivered });
      for (const message of [
        { failed: true, succeeded: true },
        { failed: false, succeeded: true },
        { failed: false, succeeded: false },
      ]) {
        assert.notProperty(yield* over(message).status(token), "undelivered");
      }
    }),
  );

  it.effect("is asked for no message when it is none", () =>
    Effect.gen(function* () {
      const l1 = over({ failed: true, succeeded: false });
      assert.notProperty(yield* l1.status(withdrawal), "undelivered");
      // it comes from the messenger, and is no message: whoever ran it again would send any call
      assert.notProperty(yield* l1.status({ ...token, data: "0x1234" }), "undelivered");
      assert.deepStrictEqual(
        l1.asked.filter((name) => name.endsWith("Messages")),
        [],
      );
    }),
  );

  it.effect("says it too when it was finalised between two reads", () =>
    Effect.gen(function* () {
      const l1: ReturnType<typeof L1.make> = L1.make({
        type: SUPER,
        games: [{ status: 2, resolvedAt: NOW - 5n * DAY }],
        proofs: [{ by: account(1), game: 0, at: NOW - 8n * DAY }],
        finalized: () => l1.asked.includes("provenWithdrawals"),
        message: () => ({ failed: true, succeeded: false }),
      });
      const status = yield* l1.status(token);
      assert(status._tag === "Finalized");
      assert.deepStrictEqual(status.undelivered as object, undelivered);
    }),
  );
});

describe("the delays of a chain", () => {
  const { minutes, days, hours, seconds: sec } = Duration;
  const afterProof = (games: ReadonlyArray<L1.Game>) =>
    Effect.map(L1.make({ type: BASE, games, proofs: [] }).delays, (delays) => delays.afterProof);

  it.effect("are those of the portal when its games end first, and those of the games else", () =>
    Effect.gen(function* () {
      // the age of the proof: 7 days. The game: 3 days and a half, and as much after it
      assert.deepStrictEqual(yield* afterProof([{}]), Duration.sum(days(7), sec(1)));
      assert.deepStrictEqual(yield* afterProof([{ clock: HOUR }]), Duration.sum(days(7), sec(1)));
      const slow = yield* afterProof([{ clock: 84n * HOUR + 60n }]);
      assert.deepStrictEqual(slow, Duration.sum(Duration.sum(days(7), minutes(1)), sec(1)));
    }),
  );

  it.effect("are the longest of the last five games that say, whichever is the last", () =>
    Effect.gen(function* () {
      const createdAt = NOW - 2n * HOUR;
      const ends = (hours: bigint) => ({ createdAt, expected: createdAt + hours * HOUR });
      const expected = Duration.sum(hours(120 + 84), sec(1));
      const disputed = { ...ends(500n), moves: 2n };
      const recent = [ends(120n), ends(24n), disputed, { blacklisted: true, clock: 900n * HOUR }];
      assert.deepStrictEqual(yield* afterProof(recent), expected);
      // one that is older is not looked at
      assert.deepStrictEqual(yield* afterProof([ends(700n), ...recent, ends(24n)]), expected);
    }),
  );

  it.effect("are those of the type that is trusted, whatever a stranger makes", () =>
    Effect.gen(function* () {
      const stranger = { type: 0, respected: false, clock: 900n * HOUR };
      const slow = { clock: 90n * HOUR };
      const expected = Duration.sum(hours(90 + 84), sec(1));
      for (const strangers of [3, 20, 60]) {
        const games = [slow, ...Array.from({ length: strangers }, () => stranger)];
        assert.deepStrictEqual(yield* afterProof(games), expected, `${strangers}`);
        // one that was of that type before the type was trusted is not looked at
        const early = { respected: false, clock: 900n * HOUR };
        assert.deepStrictEqual(yield* afterProof([slow, early]), expected);
      }
    }),
  );

  it.effect("are not said when no game says when it ends, nor when there is none", () =>
    Effect.gen(function* () {
      assert.isUndefined(yield* afterProof([{ moves: 2n }]));
      assert.isUndefined(yield* afterProof([]));
    }),
  );
});

describe("changes", () => {
  it.effect("gives a status once, though the end of the games moves with the clock", () =>
    Effect.gen(function* () {
      let now = NOW;
      const proofs: Array<L1.State["proofs"][number]> = [];
      const l1 = L1.make({ type: SUPER, games: [{ clock: HOUR }], proofs, now: () => now });
      const seen: Array<Withdrawal.Status> = [];
      yield* l1.changes(withdrawal, { interval: "1 minute", submitter: account(1) }).pipe(
        Stream.runForEach((status) => Effect.sync(() => seen.push(status))),
        Effect.forkScoped,
      );
      const minutes = Effect.fnUntraced(function* (count: number) {
        for (let minute = 0; minute < count; minute++) {
          now += 60n;
          yield* TestClock.adjust("1 minute");
        }
      });
      yield* minutes(6);
      assert.deepStrictEqual(
        seen.map(({ _tag }) => _tag),
        ["ReadyToProve"],
      );
      // the one that was given is the first, read when the clock moved for the first time
      assert.strictEqual(seconds(seen[0]!.readAt), NOW + 60n);
      // a stranger's proof is no difference for whoever named an account, and theirs is one
      proofs.push({ by: account(2), game: 0, at: now });
      yield* minutes(2);
      assert.strictEqual(seen.length, 1);
      proofs.push({ by: account(1), game: 0, at: now });
      yield* minutes(6);
      assert.deepStrictEqual(
        seen.map(({ _tag }) => _tag),
        ["ReadyToProve", "ChallengePeriod"],
      );
    }).pipe(Effect.scoped),
  );
});
