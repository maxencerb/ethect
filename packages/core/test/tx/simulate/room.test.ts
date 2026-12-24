/** How the limits of simulated calls are found, on a node that is made up: what it asks, and when it stops. */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { RpcError, Transport, Tx } from "../../../src/index.ts";
import type { Address, Hex } from "../../../src/index.ts";
import type * as Simulate from "../../../src/rpc/shapes/execution/Simulate.ts";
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

const wire = (value: bigint) => `0x${value.toString(16)}`;

/**
 * Finds the limits of made-up calls. `refuses` says from which try on the node answers with an
 * error, `forgets` from which one it leaves the last call out.
 */
const finding = Effect.fnUntraced(function* (
  models: ReadonlyArray<Model>,
  {
    fork = true,
    refuses = Infinity,
    forgets = Infinity,
    block = BLOCK,
  }: { fork?: boolean; refuses?: number; forgets?: number; block?: bigint } = {},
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
        logs: [],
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
        return tried.length >= refuses
          ? Effect.fail(RpcError.fromWire({ code: -38015, message: "block gas limit reached" }))
          : Effect.succeed([
              { ...header, calls: run(gas).slice(0, tried.length >= forgets ? -1 : undefined) },
            ]);
      }),
  });
  const calls = models.map((model) => ({
    status: "success",
    returnData: "0x",
    gasUsed: model(block) as bigint,
    logs: [],
  }));
  const answered = {
    parentHash: PARENT,
    gasLimit: block,
    ...(fork && { blockAccessListHash: HASH }),
    calls,
  } as unknown as Simulate.Simulate[number];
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
      assert.deepStrictEqual(tried.at(-1), [12_500_000n, 50_000_000n]);
      assert.strictEqual(tried.length, 5);
      // alone in its block, it may have more
      assert.deepStrictEqual(limits, [15_000_000n, 60_000_000n]);
      // nor is the first one tried
      const large = yield* finding([
        needs(10_000_000n, 10_000_000n),
        needs(45_000_000n, 45_000_000n),
      ]);
      assert.deepStrictEqual(large.tried, [[12_500_000n, 50_000_000n]]);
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

  it.effect("a call that looks at its gas keeps the first limits all went through with", () =>
    Effect.gen(function* () {
      const looks: Model = (gas) => 30_000n + (gas < 2n ** 24n ? gas : 2n ** 24n) / 100n;
      const { limits, tried } = yield* finding([looks, needs(150_000n, 50_000n)]);
      // the other one had room from the second try on
      assert.deepStrictEqual(limits[1], 240_000n);
      assert.deepStrictEqual(limits[0], (tried[1]![0]! * 12n) / 10n);
      assert.isAbove(tried.length, 2);
      assert.isBelow(tried.length, 9);
    }),
  );

  it.effect("a call that uses less with less gas, and as much with more, gets what it needs", () =>
    Effect.gen(function* () {
      // a loop that stops early when little gas is left
      const { limits } = yield* finding([(gas) => (gas < 300_000n ? 40_000n : 80_000n)]);
      assert.deepStrictEqual(limits, [480_000n]);
    }),
  );

  it.effect("a call that never does the same keeps the first limit it went through with", () =>
    Effect.gen(function* () {
      const never: Model = (gas) => (gas < 150_000n ? undefined : gas < BLOCK ? 70_000n : 80_000n);
      const { limits } = yield* finding([needs(10_000_000n, 10_000_000n), never]);
      assert.deepStrictEqual(limits, [15_000_000n, 240_000n]);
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

  it.effect("a node that refuses a try leaves the first limits, whenever it does", () =>
    Effect.gen(function* () {
      const calls = [plain, needs(900_000n, 90_000n)];
      for (const refuses of [1, 2, 3]) {
        const { limits, tried } = yield* finding(calls, { refuses });
        assert.deepStrictEqual(limits, [31_500n, 135_000n]);
        assert.strictEqual(tried.length, refuses);
      }
      // nor does an answer with a call less say anything
      for (const forgets of [1, 2]) {
        const { limits } = yield* finding(calls, { forgets });
        assert.deepStrictEqual(limits, [31_500n, 135_000n]);
      }
    }),
  );
});
