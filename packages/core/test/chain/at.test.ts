import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Result } from "effect";
import { Block, RpcError, Transport } from "../../src/index.ts";
import * as MockChain from "../harness/mockChain.ts";

const hex = (value: number | bigint) => `0x${value.toString(16)}`;

/** The moment of a Unix time in seconds. */
const moment = (seconds: number) => DateTime.makeUnsafe(seconds * 1000);

interface Node {
  /** The time of each block, in Unix seconds. */
  readonly times: ReadonlyArray<number>;
  /** What the node answers for a block, in place of the block. */
  readonly instead?: (number: number) => Effect.Effect<unknown, Transport.Error> | undefined;
}

/** `Block.at` at each of these seconds, and what the node was asked for. */
const at = (node: Node, seconds: number) =>
  Effect.gen(function* () {
    const mock = MockChain.make();
    const asked: Array<string> = [];
    const wire = (number: number) => ({
      ...mock.wireAt(0),
      hash: MockChain.hashOf(number),
      number: hex(number),
      timestamp: hex(node.times[number]!),
    });
    const result = yield* Block.at(moment(seconds)).pipe(
      Effect.result,
      Effect.provideService(Transport.Transport, {
        request: (method, params) =>
          Effect.suspend(() => {
            assert.strictEqual(method, "eth_getBlockByNumber");
            const [tag, full] = params as [string, boolean];
            assert.isFalse(full);
            asked.push(tag);
            const number = tag === "latest" ? node.times.length - 1 : Number(tag);
            const other = tag === "latest" ? undefined : node.instead?.(number);
            return other ?? Effect.succeed(number in node.times ? wire(number) : null);
          }),
      }),
    );
    return { result, asked };
  });

const found = (node: Node, seconds: number) =>
  Effect.gen(function* () {
    const { result } = yield* at(node, seconds);
    if (result._tag === "Failure") return yield* Effect.fail(result.failure);
    return result.success;
  });

/** Why there is no block, or the failure of the node. */
const refused = (node: Node, seconds: number) =>
  Effect.map(at(node, seconds), ({ result }) => {
    if (result._tag === "Success") return assert.fail(`gave block ${result.success.number}`);
    return result.failure;
  });

const steady = (length: number, pace = 2) =>
  Array.from({ length }, (_, index) => 1_000 + index * pace);

/** A node that has no block below this one. */
const without = (first: number, answer: Effect.Effect<unknown, Transport.Error>) => ({
  instead: (number: number) => (number < first ? answer : undefined),
});
const nothing = Effect.succeed(null);
const pruned = Effect.fail(
  RpcError.fromWire({ code: 4444, message: "pruned history unavailable" }),
);

describe("the block at a time", () => {
  it.effect("is the last one at that second or before it, whatever the pace of the chain", () =>
    Effect.gen(function* () {
      // paces met on the chains: two seconds, five blocks in a second, and a chain that stood still
      const paces = {
        steady: (index: number) => index * 2,
        fast: (index: number) => Math.floor(index / 5),
        changing: (index: number) =>
          index < 150 ? index * 2 : 300 + Math.floor((index - 150) / 5),
        stopped: (index: number) => index * 2 + (index > 120 ? 5_000 : 0),
      };
      for (const [name, pace] of Object.entries(paces)) {
        const times = Array.from({ length: 300 }, (_, index) => 1_000 + pace(index));
        const last = times.at(-1)!;
        for (let time = times[0]!; time < last; time += 7) {
          const head = yield* found({ times }, time);
          const expected = times.findLastIndex((each) => each <= time);
          assert.strictEqual(head.number, BigInt(expected), `${name}, at ${time}`);
          assert.strictEqual(head.timestamp, BigInt(times[expected]!));
          assert.strictEqual(head.hash, MockChain.hashOf(expected));
        }
      }
    }),
  );

  it.effect("is the last of several blocks of one second", () =>
    Effect.gen(function* () {
      const times = [1_000, 1_000, 1_001, 1_001, 1_001, 1_003, 1_003];
      assert.strictEqual((yield* found({ times }, 1_000)).number, 1n);
      assert.strictEqual((yield* found({ times }, 1_001)).number, 4n);
      assert.strictEqual((yield* found({ times }, 1_002)).number, 4n);
    }),
  );

  it.effect("counts whole seconds, as blocks do", () =>
    Effect.gen(function* () {
      const times = [1_000, 1_002, 1_004];
      assert.strictEqual((yield* found({ times }, 1_001.999)).number, 0n);
      assert.strictEqual((yield* found({ times }, 1_002)).number, 1n);
      assert.strictEqual((yield* found({ times }, 1_002.001)).number, 1n);
    }),
  );

  it.effect("fails before the first block, and says which it is", () =>
    Effect.gen(function* () {
      for (const seconds of [999, 0, -5]) {
        const error = yield* refused({ times: [1_000, 1_002] }, seconds);
        assert.instanceOf(error, Block.NotFound);
        assert.strictEqual(error.reason._tag, "BeforeFirst");
        if (error.reason._tag === "BeforeFirst") assert.strictEqual(error.reason.first.number, 0n);
      }
    }),
  );

  it.effect("takes no first block that says 1970 for the start of the chain", () =>
    Effect.gen(function* () {
      // as Ethereum, Arbitrum, Gnosis and OP Mainnet have it
      const times = [0, 1_000, 1_002, 1_004];
      for (const seconds of [999, 0, -5]) {
        const { result, asked } = yield* at({ times }, seconds);
        const { reason } = Result.getOrThrow(Result.flip(result)) as Block.NotFound;
        assert.strictEqual(reason._tag, "BeforeFirst");
        if (reason._tag === "BeforeFirst") assert.strictEqual(reason.first.number, 1n);
        assert.deepStrictEqual(asked, ["0x1", "latest", "0x0"]);
      }
      assert.strictEqual((yield* found({ times }, 1_000)).number, 1n);
    }),
  );

  it.effect(
    "is the first block until the second one, on a chain whose first block says its time",
    () =>
      Effect.gen(function* () {
        const times = [1_000, 1_100, 1_102];
        assert.strictEqual((yield* found({ times }, 1_000)).number, 0n);
        assert.strictEqual((yield* found({ times }, 1_099)).number, 0n);
        assert.strictEqual((yield* found({ times }, 1_100)).number, 1n);
      }),
  );

  it.effect("fails while a later block could still be the last one at that time", () =>
    Effect.gen(function* () {
      const times = [1_000, 1_002, 1_004];
      for (const seconds of [1_004, 1_004.5, 1_005, 9_000_000_000]) {
        const { result, asked } = yield* at({ times }, seconds);
        assert.strictEqual(result._tag, "Failure");
        if (result._tag !== "Failure") return;
        const { reason, message } = result.failure as Block.NotFound;
        assert.strictEqual(reason._tag, "NotYet");
        if (reason._tag === "NotYet") assert.strictEqual(reason.latest.number, 2n);
        assert.include(message, DateTime.formatIso(moment(seconds)));
        assert.deepStrictEqual(asked, ["0x1", "latest"]);
      }
      assert.strictEqual((yield* found({ times }, 1_003)).number, 1n);
      // a chain that has only its first block
      assert.strictEqual((yield* refused({ times: [1_000] }, 999)).reason._tag, "BeforeFirst");
      assert.strictEqual((yield* refused({ times: [1_000] }, 1_000)).reason._tag, "NotYet");
    }),
  );

  it.effect("takes four requests on a chain that kept its pace", () =>
    Effect.gen(function* () {
      const { result, asked } = yield* at({ times: steady(5_000) }, 5_001);
      assert.strictEqual(result._tag, "Success");
      assert.deepStrictEqual(asked, ["0x1", "latest", hex(2_000), hex(2_001)]);
    }),
  );

  it.effect("takes few requests on a chain that stood still, before a block or after one", () =>
    Effect.gen(function* () {
      const early = [0, 1_000, ...steady(5_000).map((time) => time + 1_000_000)];
      const late = [...steady(5_000), 1_000_000];
      for (const times of [early, late]) {
        for (const number of [1, 2, 2_500, 4_998]) {
          const { result, asked } = yield* at({ times }, times[number]!);
          if (result._tag === "Failure") return yield* Effect.fail(result.failure);
          assert.strictEqual(result.success.number, BigInt(number));
          assert.isAtMost(asked.length, 50);
        }
      }
    }),
  );

  it.effect("is found on a node that dropped its old blocks, where the node has it", () =>
    Effect.gen(function* () {
      const times = steady(400);
      for (const answer of [nothing, pruned]) {
        for (const first of [2, 3, 200, 397]) {
          const node = { times, ...without(first, answer) };
          for (const number of [first, first + 1, 398]) {
            const head = yield* found(node, times[number]! + 1);
            assert.strictEqual(head.number, BigInt(number), `from ${first} on`);
          }
          for (const number of [1, first - 1]) {
            const error = yield* refused(node, times[number]!);
            assert.instanceOf(error, Block.NotFound);
            assert.strictEqual(error.reason._tag, "Unavailable");
            if (error.reason._tag !== "Unavailable") return;
            assert.strictEqual(error.reason.oldest.number, BigInt(first));
          }
        }
      }
    }),
  );

  it.effect("is found on a node that kept its first blocks, and dropped the next ones", () =>
    Effect.gen(function* () {
      const times = steady(400);
      const instead = (number: number) => (number > 1 && number < 200 ? pruned : undefined);
      assert.strictEqual((yield* found({ times, instead }, times[300]!)).number, 300n);
      assert.strictEqual((yield* found({ times, instead }, times[200]!)).number, 200n);
      const error = yield* refused({ times, instead }, times[100]!);
      assert.strictEqual(error.reason._tag, "Unavailable");
      if (error.reason._tag === "Unavailable") assert.strictEqual(error.reason.oldest.number, 200n);
    }),
  );

  it.effect("fails with the node when it answers with another error", () =>
    Effect.gen(function* () {
      const limited = RpcError.fromWire({ code: -32005, message: "too many requests" });
      const instead = (number: number) => (number > 1 ? Effect.fail(limited) : undefined);
      const error = yield* refused({ times: steady(50), instead }, 1_010);
      assert.strictEqual(error, limited);
    }),
  );

  it.effect("fails when the node gives another block than the one asked for", () =>
    Effect.gen(function* () {
      const times = steady(50);
      const mock = MockChain.make();
      const instead = (number: number) =>
        number === 5
          ? Effect.succeed({ ...mock.wireAt(0), number: hex(6), timestamp: hex(1_010) })
          : undefined;
      const error = yield* refused({ times, instead }, 1_010);
      assert.strictEqual(error._tag, "TransportError");
      assert.strictEqual(error.reason._tag, "MalformedResponse");
    }),
  );

  it.effect("ends on a node whose times mean nothing", () =>
    Effect.gen(function* () {
      let seed = 1;
      const any = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
      for (let round = 0; round < 200; round++) {
        const times = [1_000, ...Array.from({ length: 500 }, () => any(5_000)), 4_000];
        const { result, asked } = yield* at({ times }, 2_000);
        // the block it gives, if any, is one after which a block past the time was read
        if (result._tag === "Success") assert.isAtMost(Number(result.success.timestamp), 2_000);
        assert.isBelow(asked.length, 50);
      }
    }),
  );
});
