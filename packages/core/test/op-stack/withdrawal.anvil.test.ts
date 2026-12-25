import { assert } from "@effect/vitest";
import { Cause, DateTime, Duration, Effect, Exit, Fiber, Option, Stream } from "effect";
import { createPublicClient, custom, encodeFunctionData, parseAbi } from "viem";
import { base as viemBase } from "viem/chains";
import { buildProveWithdrawal } from "viem/op-stack";
import { base, mainnet, optimism } from "../../src/chains.ts";
import {
  Abi,
  Address,
  Call,
  Contract,
  Ev,
  Fn,
  Hash,
  type Hex,
  Transport,
  Tx,
} from "../../src/index.ts";
import * as Bytes from "../../src/crypto/bytes.ts";
import { OptimismPortal, Withdrawal } from "../../src/op-stack.ts";
import { WithdrawalFinalized } from "../../src/op-stack/OptimismPortal.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { storage } from "../harness/trie.ts";
import {
  alice,
  as,
  at,
  bob,
  impersonating,
  recorded,
  proven,
  settled,
  START,
  started,
  statusOf,
} from "./kit.ts";

// A withdrawal of Base and one of OP Mainnet, from the transaction that started each to its end
// on the L1, by the code of the real contracts: the portal that checks the proof, the registry
// that trusts the games, and the games.

/** What the guardian of a chain, and whoever settles a game, can call. */
const Registry = Contract.make({
  blacklistDisputeGame: Fn.nonpayable()("blacklistDisputeGame", { inputs: [Abi.address] }),
  setRespectedGameType: Fn.nonpayable()("setRespectedGameType", { inputs: [Abi.uint32] }),
});
const Config = Contract.make({
  guardian: Fn.view()("guardian", { inputs: [], output: Abi.address }),
  superchainConfig: Fn.view()("superchainConfig", { inputs: [], output: Abi.address }),
  pause: Fn.nonpayable()("pause", { inputs: [Abi.address] }),
});
const Portal = Contract.make({
  deleteProvenWithdrawal: Fn.nonpayable()("deleteProvenWithdrawal", {
    inputs: [Abi.bytes32, Abi.address],
  }),
});
const Game = Contract.make({
  parentAddress: Fn.view()("parentAddress", { inputs: [], output: Abi.address }),
  resolveClaim: Fn.nonpayable()("resolveClaim", { inputs: [Abi.uint256, Abi.uint256] }),
  resolve: Fn.nonpayable()("resolve", { inputs: [] }),
});

const HOUR = 3_600n;
const DAY = 24n * HOUR;

/** The transactions the two withdrawals were started with. */
const ON_BASE = "0x71bf47148e05d48cc94e9ee70f3f382193390d469da86c4ec68a41ec96d74bdf";
const ON_OPTIMISM = "0x128b8201f0d7a3a8a76d97694ba83390364592ccedefdbe63da41ba72311bebd";

const guardianOf = (chain: typeof base) =>
  Effect.gen(function* () {
    const portal = OptimismPortal(chain.opStack.portal);
    const config = Config(yield* portal.systemConfig());
    return {
      guardian: yield* config.guardian(),
      registry: yield* portal.anchorStateRegistry(),
      superchain: yield* config.superchainConfig(),
    };
  }).pipe(Transport.on(mainnet));

/** 32 bytes of zeros. */
const ZEROS = `0x${"00".repeat(32)}` as const;

const seconds = (moment: DateTime.Utc | undefined) =>
  moment === undefined ? undefined : BigInt(DateTime.toEpochMillis(moment)) / 1000n;

/** The games of a status, which has to be `ReadyToProve`. */
const gamesOf = (status: Withdrawal.Status) => {
  if (status._tag !== "ReadyToProve") throw new Error(`The status is ${status._tag}`);
  return status.games;
};

/** The moment a proof can be used, of a status that has to be `ChallengePeriod`. */
const waitOf = (status: Withdrawal.Status) => {
  if (status._tag !== "ChallengePeriod") throw new Error(`The status is ${status._tag}`);
  return { ...status, until: seconds(status.until) };
};

recorded(
  "a withdrawal of OP Mainnet: proved with a game about a time, and finalised seven days later",
  Effect.gen(function* () {
    const withdrawal = yield* started(optimism, ON_OPTIMISM);
    const owner = "0xe049a640a4c62093dd77084a4b0901fece52ff9d" as Address.Address;
    const ether = { from: owner, to: owner, amount: 150_706_268_649_742_632n };
    assert.deepStrictEqual(Withdrawal.describe(withdrawal), { _tag: "Ether", ...ether });
    const games = gamesOf(yield* statusOf(withdrawal));
    const [first] = games;
    assert.strictEqual(first.type, 9);
    assert.deepStrictEqual(
      games.map(({ at }) => at._tag),
      games.map(() => "Timestamp"),
    );

    const proof = yield* proven(withdrawal, games);
    const { timestamp } = (yield* Eth.getBlockByNumber(proof.blockNumber, false).pipe(
      Transport.on(mainnet),
    ))!;
    const waiting = waitOf(yield* statusOf(withdrawal));
    assert.strictEqual(waiting.proof.submitter, alice.address);
    assert.strictEqual(waiting.proof.game, first.address);
    assert.strictEqual(seconds(waiting.proof.provenAt), timestamp);
    assert.isFalse(waiting.resolved);
    // seven days from the proof: the game is settled before that
    assert.strictEqual(waiting.until, timestamp + 7n * DAY + 1n);

    // nobody disputed the game: after its clock, anyone settles it
    yield* at(START + 4n * DAY);
    yield* Tx.send(Game(first.address).resolveClaim(0n, 512n)).pipe(Transport.on(mainnet));
    yield* Tx.send(Game(first.address).resolve()).pipe(Transport.on(mainnet));
    const resolved = waitOf(yield* statusOf(withdrawal));
    assert.isTrue(resolved.resolved);

    // the moment that was given is the first at which the portal takes it, to the second. The
    // game was settled in the meantime, and its own delay of three days and a half is what ends last
    const until = resolved.until!;
    assert.isAbove(Number(until), Number(START + 7n * DAY));
    yield* at(until - 1n);
    const early = waitOf(yield* statusOf(withdrawal));
    // a second is left, on the clock of the chain
    assert.strictEqual(early.until! - seconds(early.readAt)!, 1n);
    yield* at(until);
    const ready = yield* statusOf(withdrawal);
    assert(ready._tag === "ReadyToFinalize");
    assert.strictEqual(seconds(ready.readAt), until);
    assert.strictEqual(ready.proof.submitter, alice.address);

    // anyone finalises it, with the proof of Alice: what it carries goes to who it is for
    const finalize = Withdrawal.finalize(withdrawal, ready.proof);
    const { logs } = yield* Tx.send(finalize).pipe(Transport.on(mainnet), Effect.provide(as(bob)));
    assert.deepStrictEqual(
      Ev.decode(WithdrawalFinalized, logs).map(({ withdrawalHash, success }) => ({
        withdrawalHash,
        success,
      })),
      [{ withdrawalHash: withdrawal.hash, success: true }],
    );
    const over = yield* statusOf(withdrawal);
    assert.strictEqual(over._tag, "Finalized");
    assert.isAtLeast(Number(seconds(over.readAt)), Number(until));

    const again = yield* Effect.flip(Tx.send(finalize).pipe(Transport.on(mainnet)));
    assert(again._tag === "TxReverted");
    assert.strictEqual(
      (again.reason as { readonly _tag: string })._tag,
      "OptimismPortal_AlreadyFinalized",
    );
  }),
);

/** What a page keeps between two visits. */
type Kept = { step?: string };

/** `visit` of the page `Withdrawal`, with what it runs its requests through. */
const visit = (withdrawal: Withdrawal.Withdrawal, kept: Kept, over: Over) =>
  Effect.gen(function* () {
    const settle = (step: Tx.Pending) =>
      Effect.andThen(
        Tx.wait(step),
        Effect.sync(() => delete kept.step),
      );
    const step = Tx.fromJson(kept.step);
    if (Option.isSome(step)) yield* settle(step.value);
    const status = yield* Withdrawal.status(withdrawal);
    const call =
      status._tag === "ReadyToProve"
        ? yield* Withdrawal.prove(withdrawal, status.games).pipe(
            over(withdrawal.chainId),
            Transport.on(withdrawal.chainId),
          )
        : status._tag === "ReadyToFinalize"
          ? Withdrawal.finalize(withdrawal, status.proof)
          : undefined;
    if (call === undefined) return status;
    const pending = yield* Tx.submit(call);
    kept.step = Tx.toJson(pending);
    yield* settle(pending);
    return yield* Withdrawal.status(withdrawal);
  }).pipe(over(mainnet.id), Transport.on(mainnet));

type Over = (
  chainId: number,
) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R | Transport.Transport>;

recorded(
  "a program that dies at any of its requests goes on at the next visit, and sends each step once",
  Effect.gen(function* () {
    const withdrawal = yield* started(optimism, ON_OPTIMISM);
    const kept: Kept = {};
    let sent = 0;
    /** Dies when the request of this number is about to be sent. */
    const dyingAt = (last: number): Over => {
      let asked = 0;
      return (chainId) =>
        Effect.updateService(Transport.Transport, (inner) =>
          Transport.Transport.of({
            request: (method, params) => {
              if (method === "eth_chainId") return Effect.succeed(`0x${chainId.toString(16)}`);
              asked += 1;
              if (asked === last) return Effect.interrupt;
              if (method === "eth_sendRawTransaction") sent += 1;
              return inner.request(method, params);
            },
          }),
        );
    };
    /** Visits that die one request later each, until one ends. */
    const visits = Effect.gen(function* () {
      for (let last = 1; ; last++) {
        const exit = yield* Effect.exit(visit(withdrawal, kept, dyingAt(last)));
        if (Exit.isSuccess(exit)) return { status: exit.value, deaths: last - 1 };
        assert(Cause.hasInterruptsOnly(exit.cause), String(exit.cause));
      }
    });
    const proved = yield* visits;
    const { proof, until } = waitOf(proved.status);
    assert.isAbove(proved.deaths, 10);
    assert.strictEqual(sent, 1);
    yield* settled(proof.game, 2, until! - 4n * DAY);
    yield* at(until!);
    const finished = yield* visits;
    assert.strictEqual(finished.status._tag, "Finalized");
    assert.isAbove(finished.deaths, 5);
    assert.strictEqual(sent, 2);
    assert.deepStrictEqual(kept, {});
  }),
);

recorded(
  "a withdrawal of Base: the game that ends first is in front, and its end is what is waited for",
  Effect.gen(function* () {
    const withdrawal = yield* started(base, ON_BASE);
    // UNI, by its address on Base and the one it has on Ethereum
    assert.deepStrictEqual(Withdrawal.describe(withdrawal), {
      _tag: "Token",
      token: "0xc3de830ea07524a0761646a6a4e4be0e114a3c83" as Address.Address,
      remoteToken: "0x1f9840a85d5af5bf1d1762f925bdaddc4201f984" as Address.Address,
      from: "0xff77c0ed0b6b13a20446969107e5867abc46f53a" as Address.Address,
      to: "0x000000000000000000000000000000000000dead" as Address.Address,
      amount: 2_000n * 10n ** 18n,
    });
    const games = gamesOf(yield* statusOf(withdrawal));
    const [first] = games;
    assert.strictEqual(first.type, 621);
    assert.isAbove(games.length, 1);
    // each game is about a block the withdrawal is in, and they are in the order of their end
    for (const { at } of games) {
      assert(at._tag === "Block");
      assert.isAtLeast(Number(at.number), Number(withdrawal.blockNumber));
    }
    const ends = games.map(({ finalizableAt }) => Number(seconds(finalizableAt)));
    assert.deepStrictEqual(
      ends,
      ends.toSorted((a, b) => a - b),
    );

    yield* proven(withdrawal, games);
    const waiting = waitOf(yield* statusOf(withdrawal));
    assert.strictEqual(waiting.proof.game, first.address);
    // what was said of the game before the proof holds after it
    assert.strictEqual(waiting.until, seconds(first.finalizableAt));

    // five days after the game was made. A game of Base ends after the one it follows
    const end = waiting.until! - 1n;
    const parent = yield* Game(first.address).parentAddress().pipe(Transport.on(mainnet));
    yield* settled(parent, 2, end);
    yield* at(end);
    yield* Tx.send(Game(first.address).resolve()).pipe(Transport.on(mainnet));
    // settled in the block after, it can be used a second later: Base adds no other delay
    const resolved = waitOf(yield* statusOf(withdrawal));
    assert.isTrue(resolved.resolved);
    assert.isAtMost(Number(resolved.until), Number(end + 30n));
    yield* at(resolved.until!);
    const ready = yield* statusOf(withdrawal);
    assert(ready._tag === "ReadyToFinalize");
    yield* Tx.send(Withdrawal.finalize(withdrawal, ready.proof)).pipe(Transport.on(mainnet));
    assert.strictEqual((yield* statusOf(withdrawal))._tag, "Finalized");
  }),
);

recorded(
  "changes gives each status once, the first one at once, and ends with the withdrawal",
  Effect.gen(function* () {
    const withdrawal = yield* started(optimism, ON_OPTIMISM);
    const seen: Array<Withdrawal.Status["_tag"]> = [];
    const following = yield* Withdrawal.changes(withdrawal, { interval: "20 millis" }).pipe(
      Stream.runForEach(({ _tag }) => Effect.sync(() => seen.push(_tag))),
      Transport.on(mainnet),
      Effect.forkScoped,
    );
    const until = (tag: Withdrawal.Status["_tag"]) =>
      Effect.repeat(Effect.yieldNow, { until: () => seen.at(-1) === tag });
    yield* until("ReadyToProve");
    const games = gamesOf(yield* statusOf(withdrawal));
    yield* proven(withdrawal, games);
    yield* until("ChallengePeriod");
    yield* settled(games[0].address, 2, START + DAY);
    yield* at(START + 8n * DAY);
    yield* until("ReadyToFinalize");
    yield* Tx.send(Withdrawal.finalize(withdrawal, { submitter: alice.address })).pipe(
      Transport.on(mainnet),
    );
    yield* Fiber.join(following);
    // proved is seen twice when the game is settled before the time moves: only the tags are compared
    assert.deepStrictEqual(
      seen.filter((tag, index) => tag !== seen[index - 1]),
      ["ReadyToProve", "ChallengePeriod", "ReadyToFinalize", "Finalized"],
    );
  }),
);

recorded(
  "a game the guardian blacklists takes its proofs with it: the withdrawal is proved again with another",
  Effect.gen(function* () {
    const withdrawal = yield* started(optimism, ON_OPTIMISM);
    const games = gamesOf(yield* statusOf(withdrawal));
    yield* proven(withdrawal, games);
    const { guardian, registry } = yield* guardianOf(optimism);
    yield* impersonating(
      mainnet,
      guardian,
      Registry(registry).blacklistDisputeGame(games[0].address),
    );

    const left = gamesOf(yield* statusOf(withdrawal));
    assert.deepStrictEqual(
      left.map(({ address }) => address),
      games.slice(1).map(({ address }) => address),
    );
    const refused = yield* statusOf(withdrawal);
    assert(refused._tag === "ReadyToProve");
    assert.deepInclude(refused.refused, { submitter: alice.address, game: games[0].address });
    yield* proven(withdrawal, left);
    const again = waitOf(yield* statusOf(withdrawal));
    assert.strictEqual(again.proof.game, left[0].address);
  }),
);

recorded(
  "the day the chain moves to another type of game, one of the type before still proves a withdrawal",
  Effect.gen(function* () {
    const withdrawal = yield* started(base, ON_BASE);
    const before = gamesOf(yield* statusOf(withdrawal));
    const { guardian, registry } = yield* guardianOf(base);
    // no game is of the new type yet, in a list of 29,271
    yield* impersonating(mainnet, guardian, Registry(registry).setRespectedGameType(4242));
    const games = gamesOf(yield* statusOf(withdrawal));
    assert.deepStrictEqual(
      games.map(({ address, type }) => ({ address, type })),
      before.map(({ address }) => ({ address, type: 621 })),
    );
    // the portal takes it: it was of the type that was trusted when it was made
    yield* proven(withdrawal, games);
    assert.strictEqual(waitOf(yield* statusOf(withdrawal)).proof.game, games[0].address);
    // and no claim says how long the ones of the new type take
    assert.deepStrictEqual(yield* Withdrawal.delays(base).pipe(Transport.on(mainnet)), {});
  }),
);

recorded(
  "a game whose claim is proved false is not given, nor counted once it was used",
  Effect.gen(function* () {
    const withdrawal = yield* started(base, ON_BASE);
    const games = gamesOf(yield* statusOf(withdrawal));
    yield* proven(withdrawal, games);
    yield* settled(games[0].address, 1, START);
    const left = gamesOf(yield* statusOf(withdrawal));
    assert.notInclude(
      left.map(({ address }) => address),
      games[0].address,
    );
  }),
);

recorded(
  "a proof anyone deleted, once its game was lost, is none: the withdrawal is proved again",
  Effect.gen(function* () {
    const withdrawal = yield* started(optimism, ON_OPTIMISM);
    const games = gamesOf(yield* statusOf(withdrawal));
    yield* proven(withdrawal, games);
    yield* settled(games[0].address, 1, START);
    const before = yield* statusOf(withdrawal);
    yield* Tx.send(
      Portal(withdrawal.portal).deleteProvenWithdrawal(withdrawal.hash, alice.address),
    ).pipe(Transport.on(mainnet), Effect.provide(as(bob)));
    // the portal still lists Alice, with a proof that is all zeros
    const portal = OptimismPortal(withdrawal.portal);
    const listed = yield* portal.proofSubmitters(withdrawal.hash, 0n).pipe(Transport.on(mainnet));
    assert.strictEqual(listed, alice.address);
    assert.deepStrictEqual(
      gamesOf(yield* statusOf(withdrawal)).map(({ address }) => address),
      gamesOf(before).map(({ address }) => address),
    );
  }),
);

recorded(
  "of two proofs, the one that ends first is given, whoever made it and whenever",
  Effect.gen(function* () {
    const withdrawal = yield* started(base, ON_BASE);
    const [first, ...later] = gamesOf(yield* statusOf(withdrawal));
    const last = later.at(-1)!;
    // Bob proves it with a game that ends later, then Alice with the one that ends first
    yield* proven(withdrawal, [last]).pipe(Effect.provide(as(bob)));
    assert.strictEqual(waitOf(yield* statusOf(withdrawal)).proof.submitter, bob.address);
    yield* proven(withdrawal, [first]);
    assert.strictEqual(waitOf(yield* statusOf(withdrawal)).proof.submitter, alice.address);
    // a stranger who proves it after her with the late game changes nothing
    yield* proven(withdrawal, [last]).pipe(Effect.provide(as(bob)));
    assert.strictEqual(waitOf(yield* statusOf(withdrawal)).proof.submitter, alice.address);
  }),
);

recorded(
  "a paused portal says so, before and after the proof",
  Effect.gen(function* () {
    const withdrawal = yield* started(optimism, ON_OPTIMISM);
    const games = gamesOf(yield* statusOf(withdrawal));
    const { guardian, superchain } = yield* guardianOf(optimism);
    yield* impersonating(mainnet, guardian, Config(superchain).pause(Address.zero));
    assert.strictEqual((yield* statusOf(withdrawal))._tag, "Paused");
    const refused = yield* Effect.flip(proven(withdrawal, games));
    assert(refused._tag === "TxReverted");
    assert.strictEqual(
      (refused.reason as { readonly _tag: string })._tag,
      "OptimismPortal_CallPaused",
    );
  }),
);

recorded(
  "a withdrawal no game covers yet waits, and when one should come is told from their pace",
  Effect.gen(function* () {
    const { hash: _, ...onBase } = yield* started(base, ON_BASE);
    const hash = `0x${"11".repeat(32)}` as Hash.Hash;
    const [newest] = gamesOf(yield* statusOf({ ...onBase, hash })).toSorted((a, b) =>
      Number(b.index - a.index),
    );
    assert(newest!.at._tag === "Block");
    const blockNumber = newest!.at.number;
    // in the block of the newest game it is covered, and one block later it is not
    assert.strictEqual((yield* statusOf({ ...onBase, hash, blockNumber }))._tag, "ReadyToProve");
    const next = yield* statusOf({ ...onBase, hash, blockNumber: blockNumber + 1n });
    assert(next._tag === "WaitingToProve");
    // Base makes one about every twenty minutes
    const wait = Number(seconds(next.until)! - START);
    assert.isAbove(wait, 0);
    assert.isBelow(wait, Number(HOUR));
    // and one that is ten games away is waited for longer
    const far = yield* statusOf({ ...onBase, hash, blockNumber: blockNumber + 60_000n });
    assert(far._tag === "WaitingToProve");
    assert.isAbove(Number(seconds(far.until)! - START), 2 * Number(HOUR));

    const { hash: __, ...onOptimism } = yield* started(optimism, ON_OPTIMISM);
    const waits = yield* statusOf({ ...onOptimism, hash, timestamp: START });
    assert(waits._tag === "WaitingToProve");
    assert.isBelow(Number(seconds(waits.until)! - START), 4 * Number(HOUR));
  }),
);

recorded(
  "an old withdrawal nobody proved is given the first game made after it, where that game ends first",
  Effect.gen(function* () {
    const { hash: _, ...recent } = yield* started(base, ON_BASE);
    const hash = `0x${"11".repeat(32)}` as Hash.Hash;
    // two days older than the recorded one, in blocks of a fifth of a second: 144 games ago
    const old = {
      ...recent,
      hash,
      blockNumber: recent.blockNumber - 864_000n,
      timestamp: recent.timestamp - 2n * DAY,
    };
    const games = gamesOf(yield* statusOf(old));
    const [first] = games;
    assert(first.at._tag === "Block");
    assert.isAtLeast(Number(first.at.number), Number(old.blockNumber));
    const newest = games.toSorted((a, b) => Number(b.index - a.index))[0]!;
    // it ends days before the newest, which is given too: a node may not have the old state
    assert.isAbove(Number(newest.index - first.index), 50);
    assert.isBelow(
      Number(seconds(first.finalizableAt)),
      Number(seconds(newest.finalizableAt)! - DAY),
    );
    assert.isAtMost(games.length, 5);
  }),
);

recorded(
  "the delays are those the status says of a withdrawal proved at once",
  Effect.gen(function* () {
    const delaysOf = (chain: typeof base) =>
      Effect.map(Withdrawal.delays(chain).pipe(Transport.on(mainnet)), ({ afterProof }) =>
        afterProof === undefined ? undefined : Duration.toSeconds(afterProof),
      );
    // the age of the proof on OP Mainnet, and the clock of the game on Base
    assert.strictEqual(yield* delaysOf(optimism), Number(7n * DAY) + 1);
    assert.strictEqual(yield* delaysOf(base), Number(5n * DAY) + 1);
    const elsewhere = yield* Effect.flip(Withdrawal.delays(base).pipe(Transport.on(base)));
    assert.strictEqual(elsewhere._tag, "TransportUnknownChain");
  }),
);

recorded(
  "a portal older than the games fails with Unsupported, and a finalised withdrawal there is still told",
  Effect.gen(function* () {
    const withdrawal = yield* started(base, ON_BASE);
    const portal = "0x00000000000000000000000000000000000000a1" as Address.Address;
    // answers zero to all but `anchorStateRegistry()`, which it does not have:
    //   PUSH0 CALLDATALOAD PUSH1 e0 SHR PUSH4 5c0cba33 EQ PUSH1 13 JUMPI
    //   PUSH1 20 PUSH0 RETURN   JUMPDEST PUSH0 PUSH0 REVERT
    const code = "0x5f3560e01c635c0cba331460125760205ff35b5f5ffd";
    yield* Anvil.setCode(portal, code).pipe(Transport.on(mainnet));
    const error = yield* Effect.flip(statusOf({ ...withdrawal, portal }));
    assert(error._tag === "WithdrawalUnsupported");
    assert.strictEqual(error.portal, portal);
    assert.include(error.message, portal);
    const old = { ...base, opStack: { ...base.opStack, portal } };
    const unsaid = yield* Withdrawal.delays(old).pipe(Transport.on(mainnet), Effect.flip);
    assert.strictEqual(unsaid._tag, "WithdrawalUnsupported");
    // PUSH1 1 PUSH0 MSTORE PUSH1 20 PUSH0 RETURN: true to everything
    yield* Anvil.setCode(portal, "0x60015f5260205ff3").pipe(Transport.on(mainnet));
    assert.strictEqual((yield* statusOf({ ...withdrawal, portal }))._tag, "Finalized");
  }),
);

recorded(
  "prove takes the first game whose claim the node of the L2 has, and says when there is none",
  Effect.gen(function* () {
    const withdrawal = yield* started(base, ON_BASE);
    const [game] = gamesOf(yield* statusOf(withdrawal));
    const lie = { ...game, index: 1n, root: `0x${"de".repeat(32)}` as Hash.Hash };
    const call = yield* Withdrawal.prove(withdrawal, [lie, game]).pipe(Transport.on(base));
    assert.strictEqual((call.data.args as ReadonlyArray<unknown>)[1], game.index);

    const none = yield* Effect.flip(Withdrawal.prove(withdrawal, [lie]).pipe(Transport.on(base)));
    assert(none._tag === "WithdrawalNoGame");
    assert.strictEqual(none.withdrawal, withdrawal.hash);
    assert.deepStrictEqual(none.games, [lie]);
    // a node that has not the state says it, when no other game is left
    const elsewhere = { ...game, at: { _tag: "Block", number: 1n } as const };
    const lost = yield* Effect.flip(
      Withdrawal.prove(withdrawal, [lie, elsewhere]).pipe(Transport.on(base)),
    );
    assert.strictEqual(lost._tag, "RpcError");
    // and it stops nothing when another game is
    const found = yield* Withdrawal.prove(withdrawal, [elsewhere, game]).pipe(Transport.on(base));
    assert.deepStrictEqual(found.data.args, call.data.args);
  }),
);

recorded(
  "prove takes no game in whose state the withdrawal is not, whatever the root says",
  Effect.gen(function* () {
    const withdrawal = yield* started(base, ON_BASE);
    const [game] = gamesOf(yield* statusOf(withdrawal));
    assert(game.at._tag === "Block");
    interface Wire {
      readonly storageProof: ReadonlyArray<{ readonly proof: ReadonlyArray<Hex.Hex> }>;
    }
    /** A node that answers something else about the storage of the withdrawals. */
    const answering = (change: (proof: Wire) => object) =>
      Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          ...inner,
          request: (method, params) => {
            if (method === "eth_chainId") return Effect.succeed("0x2105");
            if (method === "eth_getStorageAt") return Effect.succeed(ZEROS);
            const answer = inner.request(method, params);
            return method === "eth_getProof"
              ? Effect.map(answer, (proof) => change(proof as Wire))
              : answer;
          },
        }),
      );
    const slotsOf = (proof: Wire, change: object) => ({
      ...proof,
      storageProof: proof.storageProof.map((slot) => ({ ...slot, ...change })),
    });

    // a storage without the withdrawal, proved, and a game that claims it
    const other = storage(new Map([[1n, 1n]]));
    const { hash, stateRoot } = (yield* Eth.getBlockByNumber(game.at.number, false).pipe(
      Transport.on(base),
    ))!;
    const claim = [ZEROS, stateRoot, other.root, hash!].map((word) => word.slice(2)).join("");
    const lie = { ...game, root: Hash.keccak256(Bytes.fromDigits(claim)) };
    const without = answering((proof) => ({
      ...slotsOf(proof, { value: "0x1", proof: other.prove("0".repeat(64)) }),
      storageHash: other.root,
    }));
    const none = yield* Effect.flip(
      Withdrawal.prove(withdrawal, [lie]).pipe(without, Transport.on(base)),
    );
    assert.strictEqual(none._tag, "WithdrawalUndone");

    // the storage of the game, and a proof that does not hold there
    const short = answering((proof) =>
      slotsOf(proof, { proof: proof.storageProof[0]!.proof.slice(0, -1) }),
    );
    const cut = yield* Effect.flip(
      Withdrawal.prove(withdrawal, [game]).pipe(short, Transport.on(base)),
    );
    assert(cut._tag === "ProofInvalid");
    assert.strictEqual(cut.part, "storage");
    assert.include(cut.message, "does not hold: it stops before its end");
    // it is said whatever the other games fail with, and stops nothing when one of them is right
    const elsewhere = { ...game, at: { _tag: "Block", number: 1n } as const };
    const refuted = { ...game, root: `0x${"de".repeat(32)}` as Hash.Hash };
    for (const games of [
      [game, refuted],
      [game, elsewhere],
      [elsewhere, game],
    ] as const) {
      const said = yield* Effect.flip(
        Withdrawal.prove(withdrawal, games).pipe(short, Transport.on(base)),
      );
      assert.strictEqual(said._tag, "ProofInvalid");
    }

    // the proof is what counts, and not the value that is written beside it
    const call = yield* Withdrawal.prove(withdrawal, [game]).pipe(Transport.on(base));
    const zero = answering((proof) => slotsOf(proof, { value: "0x0" }));
    const same = yield* Withdrawal.prove(withdrawal, [game]).pipe(zero, Transport.on(base));
    assert.deepStrictEqual(same.data.args, call.data.args);
  }),
);

recorded(
  "the call that proves is the one viem builds",
  Effect.gen(function* () {
    const withdrawal = yield* started(base, ON_BASE);
    const [game] = gamesOf(yield* statusOf(withdrawal));
    const { request } = yield* Transport.Transport.pipe(Transport.on(base));
    const client = createPublicClient({
      chain: viemBase,
      transport: custom({
        request: ({ method, params = [] }) => Effect.runPromise(request(method, params)),
      }),
    });
    assert(game.at._tag === "Block");
    const l2BlockNumber = game.at.number;
    const built = yield* Effect.promise(() =>
      buildProveWithdrawal(client, {
        account: alice.address,
        game: { ...game, l2BlockNumber, usesSuperRoots: false } as never,
        withdrawal: { ...withdrawal, withdrawalHash: withdrawal.hash },
      }),
    );
    const ours = yield* Withdrawal.prove(withdrawal, [game]).pipe(Transport.on(base));
    const encoded = yield* Call.encode(ours);
    assert.strictEqual(
      encoded.data,
      encodeFunctionData({
        abi: parseAbi([
          "struct Withdrawal { uint256 nonce; address sender; address target; uint256 value; uint256 gasLimit; bytes data; }",
          "struct Root { bytes32 version; bytes32 stateRoot; bytes32 messagePasserStorageRoot; bytes32 latestBlockhash; }",
          "function proveWithdrawalTransaction(Withdrawal withdrawal, uint256 index, Root root, bytes[] proof)",
        ]),
        functionName: "proveWithdrawalTransaction",
        args: [built.withdrawal, built.l2OutputIndex, built.outputRootProof, built.withdrawalProof],
      }),
    );
  }),
);

recorded(
  "each step fails on another chain than its own, and says which one to be on",
  Effect.gen(function* () {
    const withdrawal = yield* started(base, ON_BASE);
    const games = gamesOf(yield* statusOf(withdrawal));
    const status = yield* Effect.flip(Withdrawal.status(withdrawal).pipe(Transport.on(base)));
    assert(status._tag === "TransportUnknownChain");
    assert.strictEqual(status.chainId, 1);
    const prove = yield* Effect.flip(
      Withdrawal.prove(withdrawal, games).pipe(Transport.on(mainnet)),
    );
    assert(prove._tag === "TransportUnknownChain");
    assert.strictEqual(prove.chainId, 8453);
    assert.include(prove.message, "Transport.on(8453)");
    // the receipt of one chain, read as another's
    const { logs } = (yield* Eth.getTransactionReceipt(ON_BASE as Hash.Hash).pipe(
      Transport.on(base),
    ))!;
    const of = yield* Effect.flip(Withdrawal.of(optimism, { logs }).pipe(Transport.on(base)));
    assert(of._tag === "TransportUnknownChain");
    assert.strictEqual(of.chainId, 10);
  }),
);
