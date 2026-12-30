/** `Tx.simulateBlocks` on a node that is made up: what it asks, and what it makes of the answers. */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { encodeErrorResult } from "viem";
import { Call, Erc20, type Hex, RpcError, Transport, Tx } from "../../../src/index.ts";
import { Probe } from "../../contract/definitions.ts";
import * as CompiledProbe from "../../fixtures/contracts/Probe.ts";
import { alice, bob, made, word } from "./kit.ts";

const ZERO = `0x${"00".repeat(32)}`;
const probe = made(1);
const value = { to: probe, data: Probe.value() };
const set = { to: probe, data: Probe.set(7n) };

/** What a call did: the word it returned, or its error. */
type Did = bigint | { readonly code: number; readonly message: string; readonly data?: Hex.Hex };

const quantity = (value: bigint) => `0x${value.toString(16)}`;

/** A block of the answer. */
const block = (number: bigint, ...did: ReadonlyArray<Did>) => ({
  hash: ZERO,
  parentHash: ZERO,
  sha3Uncles: ZERO,
  miner: `0x${"00".repeat(20)}`,
  stateRoot: ZERO,
  transactionsRoot: ZERO,
  receiptsRoot: ZERO,
  logsBloom: null,
  number: quantity(number),
  gasLimit: "0x1c9c380",
  gasUsed: "0x0",
  timestamp: "0x0",
  extraData: "0x",
  size: "0x0",
  uncles: [],
  transactions: [],
  calls: did.map((one) => ({
    status: typeof one === "bigint" ? "0x1" : "0x0",
    returnData: typeof one === "bigint" ? `0x${word(one)}` : "0x",
    gasUsed: "0x5209",
    logs: [],
    ...(typeof one !== "bigint" && { error: one }),
  })),
});

const failed = (sender: Hex.Hex, value: bigint): Did => ({
  code: 3,
  message: "execution reverted",
  data: encodeErrorResult({ abi: CompiledProbe.abi, errorName: "Failed", args: [sender, value] }),
});

/** A block of a request, as it goes to the node. */
interface Asked {
  readonly blockOverrides?: unknown;
  readonly stateOverrides?: unknown;
  readonly calls?: ReadonlyArray<Record<string, unknown>>;
}

/** A node that answers a simulation with what `answer` gives for its blocks, and no code anywhere. */
const node = (answer: (blocks: ReadonlyArray<Asked>) => unknown) => {
  const requests: Array<readonly [method: string, params: any]> = [];
  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend(() => {
        requests.push([method, params]);
        if (method !== "eth_simulateV1") return Effect.succeed("0x");
        const answered = answer((params as any)[0].blockStateCalls);
        return answered instanceof RpcError.RpcError
          ? Effect.fail(answered)
          : Effect.succeed(answered);
      }),
  });
  return { requests, provide: Effect.provideService(Transport.Transport, transport) };
};

describe("Tx.simulateBlocks: what a node is asked and answers", () => {
  it.effect("asks once for all the blocks, each with its own overrides", () =>
    Effect.gen(function* () {
      const { requests, provide } = node(() => [block(2n, 0n, 1n), block(3n, 2n)]);
      const blocks = yield* Tx.simulateBlocks(
        [
          { calls: [value, value], stateOverride: { [bob]: { balance: 1n } } },
          { blockOverride: { time: 600n }, calls: [value] },
        ],
        { from: alice, block: 1n },
      ).pipe(provide);
      assert.deepStrictEqual(blocks, [{ results: [0n, 1n] }, { results: [2n] }]);
      assert.strictEqual(requests.length, 1);
      const [method, [{ blockStateCalls }, on]] = requests[0]!;
      assert.strictEqual(method, "eth_simulateV1");
      assert.strictEqual(on, "0x1");
      const { data } = yield* Call.encode(value);
      const call = { from: alice, to: probe, data, value: "0x0" };
      // addresses go out with their checksum
      assert.deepStrictEqual(JSON.parse(JSON.stringify(blockStateCalls).toLowerCase()), [
        { stateoverrides: { [bob]: { balance: "0x1" } }, calls: [call, call] },
        { blockoverrides: { time: "0x258" }, calls: [call] },
      ]);
    }),
  );

  it.effect("what is piped around is for the first block, which says it better", () =>
    Effect.gen(function* () {
      const { requests, provide } = node(() => [block(2n, 0n), block(3n, 0n)]);
      const asked = Effect.fnUntraced(function* (first: Omit<Tx.SimulatedBlock, "calls">) {
        yield* Tx.simulateBlocks([{ calls: [value], ...first }, { calls: [value] }], {
          from: alice,
        }).pipe(Call.block("finalized"), Call.blockOverride({ time: 600n }), provide);
        const [, [{ blockStateCalls }, on]] = requests.at(-1)!;
        return [on, ...blockStateCalls.map(({ blockOverrides }: Asked) => blockOverrides)];
      });
      assert.deepStrictEqual(yield* asked({}), ["finalized", { time: "0x258" }, undefined]);
      assert.deepStrictEqual(yield* asked({ blockOverride: { time: 700n } }), [
        "finalized",
        { time: "0x2bc" },
        undefined,
      ]);
    }),
  );

  it.effect("leaves out the empty blocks that a node fills in up to a number", () =>
    Effect.gen(function* () {
      const { provide } = node(() => [block(2n, 1n), block(3n), block(4n), block(5n, 2n)]);
      const blocks = yield* Tx.simulateBlocks(
        [{ calls: [value] }, { blockOverride: { number: 5n }, calls: [value] }],
        { from: alice },
      ).pipe(provide);
      assert.deepStrictEqual(blocks, [{ results: [1n] }, { results: [2n] }]);
    }),
  );

  it.effect("a revert says its place among the calls of all the blocks, and its reason", () =>
    Effect.gen(function* () {
      const { requests, provide } = node(() => [block(2n, 0n, 0n), block(3n, 0n, failed(bob, 7n))]);
      const error = yield* Tx.simulateBlocks(
        [{ calls: [set, value] }, { calls: [value, { to: probe, data: Probe.fail() }] }],
        { from: alice },
      ).pipe(provide, Effect.flip);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 3);
      assert.deepInclude(error.reason, { _tag: "Failed", value: 7n });
      assert.strictEqual(requests.length, 1);
    }),
  );

  it.effect("looks for the call that left no gas to those after it, across the blocks", () =>
    Effect.gen(function* () {
      const burnt: Did = { code: -32015, message: "invalid opcode: INVALID" };
      // the third call burns all: whoever comes after it is refused, and all with it
      const { requests, provide } = node((blocks) => {
        const count = blocks.flatMap(({ calls = [] }) => calls).length;
        if (count > 3) {
          return RpcError.fromWire({ code: -38013, message: "intrinsic gas too low" });
        }
        let at = 0;
        return blocks.map(({ calls = [] }, index) =>
          block(BigInt(index) + 2n, ...calls.map((): Did => (at++ === 2 ? burnt : 0n))),
        );
      });
      const error = yield* Tx.simulateBlocks(
        [{ calls: [value, value] }, { calls: [value, value] }, { calls: [value] }],
        { from: alice },
      ).pipe(provide, Effect.flip);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 2);
      assert.deepStrictEqual(
        requests.map(([, [{ blockStateCalls }]]) =>
          blockStateCalls.map(({ calls }: Asked) => calls!.length),
        ),
        [[2, 2, 1], [2], [2, 1]],
      );
    }),
  );

  it.effect("a node without the method, or that forgets calls, is a failure with its reason", () =>
    Effect.gen(function* () {
      const answers = [
        () => RpcError.fromWire({ code: -32601, message: "the method does not exist" }),
        () => [block(2n, 0n)],
        () => [],
      ];
      for (const answer of answers) {
        const { requests, provide } = node(answer);
        const error = yield* Tx.simulateBlocks([{ calls: [value] }, { calls: [value] }], {
          from: alice,
        }).pipe(provide, Effect.flip);
        assert.instanceOf(error, Tx.Unsupported);
        assert.strictEqual(error.reason._tag, "Simulation");
        assert.strictEqual(requests.length, 1);
      }
    }),
  );

  it.effect("any other refusal of the node is given as it is", () =>
    Effect.gen(function* () {
      const message = "block timestamps must be in order: 1 <= 2";
      const { provide } = node(() => RpcError.fromWire({ code: -38021, message }));
      const error = yield* Tx.simulateBlocks([{ calls: [value] }], { from: alice }).pipe(
        provide,
        Effect.flip,
      );
      assert.deepInclude(error, { _tag: "RpcError", message });
    }),
  );

  it.effect("a token that returns nothing gives true in any block, where it has code", () =>
    Effect.gen(function* () {
      const token = made(2);
      const nothing = {
        ...block(3n, 0n),
        calls: [{ ...block(3n, 0n).calls[0], returnData: "0x" }],
      };
      const transfer = Erc20(token).transfer(bob, 1n);
      const { requests, provide } = node(() => [block(2n, 0n), nothing]);
      // the code that the first block pretends is there for the second: nothing is asked for it
      const pretended = yield* Tx.simulateBlocks(
        [{ calls: [value], stateOverride: { [token]: { code: "0xfe" } } }, { calls: [transfer] }],
        { from: alice },
      ).pipe(provide);
      assert.deepStrictEqual(pretended, [{ results: [0n] }, { results: [true] }]);
      assert.deepStrictEqual(
        requests.map(([method]) => method),
        ["eth_simulateV1"],
      );
      const error = yield* Tx.simulateBlocks([{ calls: [value] }, { calls: [transfer] }], {
        from: alice,
      }).pipe(provide, Effect.flip);
      assert.strictEqual(error._tag, "AbiError");
    }),
  );

  it.effect("asks nothing for no calls, and gives a result for each block", () =>
    Effect.gen(function* () {
      const { requests, provide } = node(() => []);
      const none = yield* Tx.simulateBlocks([], { from: alice }).pipe(provide);
      assert.deepStrictEqual<ReadonlyArray<unknown>>(none, []);
      const empty = yield* Tx.simulateBlocks([{ calls: [] }, { calls: [] }], { from: alice }).pipe(
        provide,
      );
      assert.deepStrictEqual<unknown>(empty, [{ results: [] }, { results: [] }]);
      assert.strictEqual(requests.length, 0);
    }),
  );

  it.effect("a block with no call is made between two that have some", () =>
    Effect.gen(function* () {
      const { requests, provide } = node(() => [block(2n, 1n), block(3n), block(4n, 2n)]);
      const blocks = yield* Tx.simulateBlocks(
        [{ calls: [value] }, { calls: [], blockOverride: { time: 9n } }, { calls: [value] }],
        { from: alice },
      ).pipe(provide);
      assert.deepStrictEqual<unknown>(blocks, [
        { results: [1n] },
        { results: [] },
        { results: [2n] },
      ]);
      assert.strictEqual(requests[0]![1][0].blockStateCalls.length, 3);
    }),
  );
});
