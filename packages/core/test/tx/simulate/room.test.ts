/** How the limits of simulated calls are found, on a node that is made up: what it asks, and when it stops. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Result, Schema } from "effect";
import { TestClock } from "effect/testing";
import { RpcError, Transport, Tx } from "../../../src/index.ts";
import type { Address, Hex } from "../../../src/index.ts";
import type { Made } from "../../../src/internal/oneBlock.ts";
import { room } from "../../../src/tx/simulate/room.ts";
import * as Counting from "../../harness/counting.ts";

const PARENT = `0x${"ab".repeat(32)}` as Hex.Hex;
const HASH = `0x${"cd".repeat(32)}` as Hex.Hex;
const BLOCK = 60_000_000n;
const to = `0x${"11".repeat(20)}` as Address.Address;

/** What a call uses with this much gas. `undefined` when it runs out, `reverts` when it gives up. */
type Model = (gas: bigint) => bigint | { readonly reverts: bigint } | undefined;

/** A call that uses `used`, and fails with less than `need`. */
const needs =
  (need: bigint, used: bigint): Model =>
  (gas) =>
    gas < need ? undefined : used;

const LOG = {
  address: to,
  topics: [],
  data: "0x",
  blockHash: HASH,
  blockNumber: "0x2",
  transactionHash: HASH,
  transactionIndex: "0x0",
  logIndex: "0x0",
  removed: false,
};

const wire = (value: bigint) => `0x${value.toString(16)}`;

/**
 * Finds the limits of made-up calls. `refuses` says from which try on the node answers with an
 * error, and `until` which one it answers again, `said` in which words, `forgets` from which try it
 * leaves the last call out, and `logs` how many a call writes with this much gas. One that `counts`
 * refuses a call that is given more than those before it left of the block, as Geth does.
 */
const finding = Effect.fnUntraced(function* (
  models: ReadonlyArray<Model>,
  {
    fork = true,
    refuses = Infinity,
    until = Infinity,
    said = "too many requests",
    forgets = Infinity,
    block = BLOCK,
    logs = () => 0,
    counts = false,
    maxUsedGas,
  }: {
    fork?: boolean;
    refuses?: number;
    until?: number;
    said?: string;
    forgets?: number;
    block?: bigint;
    logs?: (gas: bigint) => number;
    counts?: boolean;
    maxUsedGas?: (used: bigint) => bigint;
  } = {},
) {
  const counter = Counting.make();
  const tried: Array<ReadonlyArray<bigint>> = [];
  const run = (gas: ReadonlyArray<bigint>) =>
    models.map((model, index) => {
      const used = model(gas[index]!) ?? { reverts: gas[index]! };
      const failed = typeof used === "object";
      return {
        status: failed ? "0x0" : "0x1",
        returnData: failed ? "0xdead" : "0x",
        gasUsed: wire(failed ? used.reverts : used),
        logs: failed ? [] : Array.from({ length: logs(gas[index]!) }, () => LOG),
        ...(failed && {
          error: { code: 3, message: "execution reverted", data: "0xdead" },
        }),
      };
    });
  const empty = `0x${"00".repeat(32)}`;
  const header = {
    ...Object.fromEntries(
      ["sha3Uncles", "stateRoot", "transactionsRoot", "receiptsRoot", "mixHash"].map((name) => [
        name,
        empty,
      ]),
    ),
    hash: HASH,
    parentHash: PARENT,
    miner: to,
    number: "0x2",
    timestamp: "0x1",
    gasLimit: wire(block),
    gasUsed: "0x0",
    extraData: "0x",
    logsBloom: `0x${"00".repeat(256)}`,
    nonce: "0x0000000000000000",
    difficulty: "0x0",
    size: "0x1",
    baseFeePerGas: "0x1",
    transactions: [],
    uncles: [],
  };
  const node = Transport.Transport.of({
    request: (_, params) =>
      Effect.suspend(() => {
        const [{ blockStateCalls }] = params as [any];
        const gas = blockStateCalls[0].calls.map(({ gas }: { gas: Hex.Hex }) => BigInt(gas));
        tried.push(gas);
        let left = block;
        for (const [index, model] of models.entries()) {
          const limit = gas[index]!;
          if (counts && limit > left) {
            const message = `block gas limit reached: remaining: ${left}, required: ${limit}`;
            return Effect.fail(RpcError.fromWire({ code: -38015, message }));
          }
          const used = model(limit);
          // what runs out of gas burns all it has
          left -= typeof used === "bigint" ? used : (used?.reverts ?? limit);
        }
        return tried.length >= refuses && tried.length < until
          ? Effect.fail(RpcError.fromWire({ code: -32000, message: said }))
          : Effect.succeed([
              { ...header, calls: run(gas).slice(0, tried.length >= forgets ? -1 : undefined) },
            ]);
      }),
  });
  const calls = models.map((model) => ({
    status: "success",
    returnData: "0x",
    gasUsed: model(block) as bigint,
    logs: Array.from({ length: logs(block) }, () => LOG),
    ...(maxUsedGas !== undefined && { maxUsedGas: maxUsedGas(model(block) as bigint) }),
  }));
  const answered = {
    on: { blockHash: PARENT },
    gasLimit: block,
    ...(fork && { blockAccessListHash: HASH }),
    calls,
  } as unknown as Made;
  const stateOverrides = { [to]: { balance: 7n } } as const;
  const found = yield* room({ calls: models.map(() => ({ to })), stateOverrides }, answered).pipe(
    counter.provide,
    Effect.provideService(Transport.Transport, node),
  );
  return { ...found, tried, requests: counter.requests };
});

const plain = needs(21_000n, 21_000n);

describe("the room of simulated calls", () => {
  it.effect("before Glamsterdam nothing is tried", () =>
    Effect.gen(function* () {
      const { limits, tried } = yield* finding([plain, needs(900_000n, 90_000n)], { fork: false });
      assert.deepStrictEqual(limits, [31_500n, 135_000n]);
      assert.deepStrictEqual(tried, []);
    }),
  );

  it.effect("calls that have room are tried once, with no margin, and go out with it", () =>
    Effect.gen(function* () {
      const { limits, tried, requests } = yield* finding([plain, needs(100_000n, 100_000n)]);
      assert.deepStrictEqual(tried, [[26_250n, 125_000n]]);
      assert.deepStrictEqual(limits, [31_500n, 150_000n]);
      // on the block the first simulation ran on, and on the same state
      const [asked, block] = requests[0]!.params as [any, unknown];
      assert.deepStrictEqual(block, { blockHash: PARENT });
      assert.deepStrictEqual(asked.blockStateCalls[0].stateOverrides, { [to]: { balance: "0x7" } });
    }),
  );

  it.effect("every call that falls short is raised at once, and the others are left", () =>
    Effect.gen(function* () {
      const { limits, tried } = yield* finding([
        needs(700_000n, 80_000n),
        plain,
        needs(300_000n, 200_000n),
        needs(150_000n, 40_000n),
      ]);
      assert.deepStrictEqual(tried, [
        [100_000n, 26_250n, 250_000n, 50_000n],
        [200_000n, 26_250n, 500_000n, 200_000n],
        [400_000n, 26_250n, 500_000n, 200_000n],
        [800_000n, 26_250n, 500_000n, 200_000n],
      ]);
      assert.deepStrictEqual(limits, [960_000n, 31_500n, 600_000n, 240_000n]);
    }),
  );

  it.effect("the margin of the program is on the limit that was found", () =>
    Effect.gen(function* () {
      const calls = [plain, needs(300_000n, 80_000n)];
      const none = yield* Effect.provideService(finding(calls), Tx.GasMargin, 0);
      assert.deepStrictEqual(none.limits, [26_250n, 400_000n]);
      const twice = yield* Effect.provideService(finding(calls), Tx.GasMargin, 1);
      assert.deepStrictEqual(twice.limits, [52_500n, 800_000n]);
      assert.deepStrictEqual(twice.tried, none.tried);
    }),
  );

  it.effect("no limit is above what the calls before it leave of the block", () =>
    Effect.gen(function* () {
      const { limits, tried } = yield* finding([
        needs(10_000_000n, 10_000_000n),
        needs(45_000_000n, 4_000_000n),
      ]);
      assert.deepStrictEqual(tried.at(-1), [12_500_000n, 47_500_000n]);
      assert.strictEqual(tried.length, 5);
      // alone in its block, it may have more
      assert.deepStrictEqual(limits, [15_000_000n, 57_000_000n]);
      // nor is the first one tried
      const large = yield* finding([
        needs(10_000_000n, 10_000_000n),
        needs(45_000_000n, 45_000_000n),
      ]);
      assert.deepStrictEqual(large.tried, [[12_500_000n, 47_500_000n]]);
    }),
  );

  it.effect("a call that fails with all there is fails, as if it had at first", () =>
    Effect.gen(function* () {
      let asked = 0;
      // it went through once, with no limit: that was asked before
      const moody: Model = () => (asked++ === 0 ? 50_000n : undefined);
      const { calls, tried } = yield* finding([moody], { block: 1_000_000n });
      assert.deepStrictEqual(tried, [[62_500n], [200_000n], [400_000n], [800_000n], [1_000_000n]]);
      assert.strictEqual(calls[0]!.status, "failure");
      assert.strictEqual(calls[0]!.error!.data, "0xdead");
    }),
  );

  it.effect("a call that looks at its gas is not raised, not even for the need of another", () =>
    Effect.gen(function* () {
      const looks: Model = (gas) => 30_000n + (gas < 2n ** 24n ? gas : 2n ** 24n) / 100n;
      const { limits, tried } = yield* finding([looks, needs(700_000n, 80_000n)]);
      assert.deepStrictEqual(
        tried.map(([, gas]) => gas),
        [100_000n, 200_000n, 400_000n, 800_000n],
      );
      assert.strictEqual(new Set(tried.map(([gas]) => gas)).size, 1);
      // half as much again as it used with no limit
      assert.deepStrictEqual(limits, [((looks(BLOCK) as bigint) * 3n) / 2n, 960_000n]);
      const alone = yield* finding([looks]);
      assert.strictEqual(alone.tried.length, 1);
    }),
  );

  it.effect("a call that uses less and says less is raised until it says as much", () =>
    Effect.gen(function* () {
      // it goes through, and leaves out what it has no gas for
      const stops: Model = (gas) => (gas < 300_000n ? 40_000n : 80_000n);
      const { limits } = yield* finding([stops], { logs: (gas) => (gas < 300_000n ? 1 : 2) });
      assert.deepStrictEqual(limits, [480_000n]);
    }),
  );

  it.effect("a call that never does the same goes out with all there is", () =>
    Effect.gen(function* () {
      const never: Model = (gas) => (gas < BLOCK ? 90_000n : 80_000n);
      const { limits } = yield* finding([needs(10_000_000n, 10_000_000n), never]);
      // what the first one leaves of the block, and the margin
      assert.deepStrictEqual(limits, [15_000_000n, ((BLOCK - 12_500_000n) * 6n) / 5n]);
    }),
  );

  it.effect("a call that is short late takes no round more than the others", () =>
    Effect.gen(function* () {
      for (const [block, most] of [
        [60_000_000n, 11],
        [200_000_000n, 12],
      ] as const) {
        // the second one has nothing to do until the first one goes through
        let done = false;
        const first: Model = (gas) => {
          done = gas >= 12_000_000n;
          return done ? 30_000n : undefined;
        };
        const second: Model = (gas) => (done && gas < block - 40_000n ? undefined : 30_000n);
        const { tried } = yield* finding([first, second], { block });
        assert.strictEqual(tried.length, most);
      }
    }),
  );

  it.effect("a call that gives up early for want of gas has not gone through", () =>
    Effect.gen(function* () {
      // `require(gasleft() > …)`: it fails, and used less than at first
      const { limits } = yield* finding([
        (gas) => (gas < 55_000_000n ? { reverts: 3_000n } : 4_000_000n),
      ]);
      assert.deepStrictEqual(limits, [BLOCK]);
    }),
  );

  it.effect("a call that hides a lack of gas is not taken for one of those", () =>
    Effect.gen(function* () {
      // it burns what it has, and succeeds. Its room is above 2^24
      const hides: Model = (gas) => (gas < 20_000_000n ? (gas * 63n) / 64n : 3_000_000n);
      const { limits } = yield* finding([hides]);
      assert.deepStrictEqual(limits, [36_000_000n]);
    }),
  );

  it.effect("what the calls before took of the block is counted before the refund", () =>
    Effect.gen(function* () {
      const calls = [needs(1_000_000n, 1_000_000n), needs(58_000_000n, 1_000_000n)];
      // at most a fifth is given back
      const { tried } = yield* finding(calls);
      assert.deepStrictEqual(tried.at(-1), [1_250_000n, BLOCK - 1_250_000n]);
      // or what the node says
      const said = yield* finding(calls, { maxUsedGas: () => 1_100_000n });
      assert.deepStrictEqual(said.tried.at(-1), [1_250_000n, BLOCK - 1_100_000n]);
    }),
  );

  it.effect("a call that burns all it is given leaves the others what the node has left", () =>
    Effect.gen(function* () {
      const large = needs(9_700_000n, 9_700_000n);
      const { limits, tried } = yield* finding([needs(800_000n, 90_000n), large, large, large], {
        block: 30_000_000n,
        counts: true,
        maxUsedGas: (used) => used,
      });
      assert.deepStrictEqual(tried, [
        // the last one: what it used, as the others may take all of theirs
        [112_500n, 12_125_000n, 12_125_000n, 9_700_000n],
        [225_000n, 12_125_000n, 12_125_000n, 9_700_000n],
        [450_000n, 12_125_000n, 12_125_000n, 9_700_000n],
        [900_000n, 12_125_000n, 12_125_000n, 9_700_000n],
      ]);
      // each is alone in its block when it is sent
      assert.deepStrictEqual(limits, [1_080_000n, 14_550_000n, 14_550_000n, 14_550_000n]);
    }),
  );

  it.effect.prop(
    "whatever they need, a limit that comes out is enough, in 12 tries at most",
    [
      Schema.Array(
        Schema.Struct({
          // from 21,000 gas to 43 million, and up to 30 times as much that has to be there
          doublings: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 11 })),
          quarters: Schema.Int.check(Schema.isBetween({ minimum: 4, maximum: 120 })),
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(6)),
    ],
    ([list]) =>
      Effect.gen(function* () {
        const block = 200_000_000n;
        const calls = list.map(({ doublings, quarters }) => {
          const used = 21_000n << BigInt(doublings);
          return { used, need: (used * BigInt(quarters)) / 4n };
        });
        // they went through with no limit, one after the other
        let before = 0n;
        for (const { used, need } of calls) {
          if (before + need > block) return;
          before += used;
        }
        const models = calls.map(({ used, need }) => needs(need, used));
        const found = yield* finding(models, {
          block,
          counts: true,
          maxUsedGas: (used) => used,
        }).pipe(Effect.provideService(Tx.GasMargin, 0), Effect.result);
        const isFound =
          Result.isSuccess(found) &&
          found.success.calls.every(({ status }) => status === "success");
        if (isFound) {
          const { limits, tried } = found.success;
          assert.isTrue(calls.every(({ need }, index) => limits[index]! >= need));
          assert.isAtMost(tried.length, 12);
        }
        // a list that fits with twice what each needs is never refused
        const roomy = calls.reduce((total, { used, need }) => {
          const most = [(used * 5n) / 4n, 2n * need, 200_000n];
          return total + most.reduce((one, other) => (one > other ? one : other));
        }, 0n);
        if (roomy <= block) assert.isTrue(isFound);
      }),
    { arbitrary: { runs: 300 } },
  );

  it.effect("a node that refuses a try is what it fails with, whenever it does", () =>
    Effect.gen(function* () {
      const calls = [plain, needs(900_000n, 90_000n)];
      for (const refuses of [1, 2, 3]) {
        const error = yield* Effect.flip(finding(calls, { refuses }));
        assert.strictEqual(error._tag, "RpcError");
        assert.strictEqual(error.message, "too many requests");
      }
      // nor does an answer with a call less say anything
      for (const forgets of [1, 2]) {
        const error = yield* Effect.flip(finding(calls, { forgets }));
        assert.strictEqual(error._tag, "TransportError");
        assert.include(error.message, "answers for 1 of them");
      }
    }),
  );

  for (const said of [
    "header not found",
    "header for hash not found",
    `block not found: hash ${PARENT}`,
  ]) {
    it.effect(`a server without the block is asked again: ${said}`, () =>
      Effect.gen(function* () {
        const calls = [plain, needs(150_000n, 90_000n)];
        const looking = yield* Effect.forkChild(finding(calls, { said, refuses: 2, until: 4 }));
        yield* TestClock.adjust("300 millis");
        const { limits, tried } = yield* Fiber.join(looking);
        assert.deepStrictEqual(limits, [31_500n, 270_000n]);
        // two that were refused
        assert.strictEqual(tried.length, 4);
        // and a second and a half at most
        const waiting = yield* Effect.forkChild(Effect.flip(finding(calls, { said, refuses: 1 })));
        yield* TestClock.adjust("1500 millis");
        assert.strictEqual((yield* Fiber.join(waiting)).message, said);
      }),
    );
  }
});
