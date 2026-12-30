import { assert, describe } from "@effect/vitest";
import { Effect, Fiber, Stream } from "effect";
import { Ev, RpcError, Transport, TransportError } from "../../src/index.ts";
import { Transfer } from "../contract/definitions.ts";
import { told } from "./kit.ts";
import * as MockNode from "./mockNode.ts";
import { it, noting, over, poll } from "./unit.ts";

/** A page as its blocks and its events. */
const shown = ({ fromBlock, toBlock, events }: Ev.Page<typeof Transfer>) =>
  [`${fromBlock}..${toBlock}`, ...events.map(told)].join(" ");

/** A mock node that knows which block is final, and how often it was asked. */
const finalizing = (node: MockNode.MockNode, last: () => bigint | null | Transport.Error) => {
  const state = { asked: 0 };
  const transport = Transport.Transport.of({
    request: (method, params) => {
      const tag = (params as ReadonlyArray<unknown>)[0];
      if (tag !== "finalized" && tag !== "safe") return node.transport.request(method, params);
      state.asked++;
      const answer = last();
      if (answer !== null && typeof answer === "object") return Effect.fail(answer);
      return Effect.succeed(
        answer === null ? null : { ...node.chain.wireAt(0), number: `0x${answer.toString(16)}` },
      );
    },
  });
  return { state, run: over({ transport } as never) };
};

const options = { address: MockNode.token, fromBlock: 0n, confirmations: "finalized" } as const;

const refusal = new RpcError.RpcError({
  code: -39001,
  message: "Unknown block",
  reason: { _tag: "Unknown" },
});

describe('confirmations: "safe" and "finalized"', () => {
  it.effect("gives the blocks up to the one of the tag, and no reorg after it", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 18 });
      node.emit();
      node.emit();
      let last = 18n;
      const { state, run } = finalizing(node, () => last);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(Ev.pages(Transfer, options));
        yield* has(2);
        // block 19 has an event, and is not final. A page has caught up at the head it names
        assert.deepStrictEqual(seen.map(shown), ["0..3", "4..18 +1@18"]);
        assert.deepStrictEqual(
          seen.map(({ head }) => head),
          [18n, 18n],
        );
        node.reorg(1, 0);
        node.emit(0);
        node.emit();
        yield* poll;
        assert.strictEqual(seen.length, 2);
        last = 20n;
        node.emit(0);
        yield* poll;
        yield* has(3);
        assert.deepStrictEqual(seen.slice(2).map(shown), ["19..20 +3@20"]);
        // once at the start, and once for what each poll found
        assert.strictEqual(state.asked, 3);
      }).pipe(run);
    }),
  );

  it.effect("goes neither back with a node that is behind, nor past the latest block", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 6 });
      let last = 3n;
      const { run } = finalizing(node, () => last);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(Ev.pages(Transfer, options));
        yield* has(1);
        last = 1n;
        node.emit(0);
        yield* poll;
        assert.deepStrictEqual(seen.map(shown), ["0..3"]);
        // the node that knows the tag is ahead of the one that gave the head
        node.emit(0);
        node.emit(0);
        last = 9n;
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(seen.slice(1).map(shown), ["4..8"]);
      }).pipe(run);
    }),
  );

  it.effect("keeps the last one when a node that just started has none", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 6 });
      let last: bigint | null | RpcError.RpcError = 3n;
      const { state, run } = finalizing(node, () => last);
      yield* Effect.gen(function* () {
        const { seen, has, fiber } = yield* noting(Ev.pages(Transfer, options));
        yield* has(1);
        for (const none of [null, refusal]) {
          last = none;
          node.emit(0);
          yield* poll;
        }
        assert.deepStrictEqual([state.asked, fiber.pollUnsafe()], [3, undefined]);
        last = 5n;
        node.emit(0);
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(seen.map(shown), ["0..3", "4..5"]);
      }).pipe(run);
    }),
  );

  it.effect("Ev.watch gives an event once its block has the tag", () =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      node.emit();
      node.emit();
      let last = 3n;
      const { run } = finalizing(node, () => last);
      yield* Effect.gen(function* () {
        const { seen, has } = yield* noting(
          Ev.watch(Transfer, { ...options, confirmations: "safe" }).pipe(Stream.map(told)),
        );
        yield* has(1);
        yield* poll;
        assert.deepStrictEqual(seen, ["+1@3"]);
        last = 4n;
        node.emit(0);
        yield* poll;
        yield* has(2);
        assert.deepStrictEqual(seen, ["+1@3", "+2@4"]);
      }).pipe(run);
    }),
  );

  it.effect.each([
    { why: "refuses the tag", answer: refusal, words: ` (${refusal.message})` },
    { why: "has no such block", answer: null, words: "" },
  ])("says it when the node $why", ({ answer, words }) =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const { run } = finalizing(node, () => answer);
      const { fiber } = yield* noting(Ev.pages(Transfer, options)).pipe(run);
      const error = yield* Effect.flip(Fiber.join(fiber));
      assert.strictEqual(error._tag, "TransportError");
      assert.strictEqual(
        (error as Error).message,
        `The node gives no "finalized" block${words}: its chain may have none. Give confirmations as a number of blocks`,
      );
    }),
  );

  it.effect.each([
    {
      why: "is not reached",
      answer: new TransportError.TransportError({
        reason: { _tag: "Unreachable" },
        message: "no node",
      }),
    },
    {
      why: "is over its rate",
      answer: RpcError.fromWire({ code: -32005, message: "rate limit exceeded" }),
    },
  ])("fails as it did, and says nothing of the chain, when the node $why", ({ answer }) =>
    Effect.gen(function* () {
      const node = MockNode.make({ length: 3 });
      const { run } = finalizing(node, () => answer);
      const { fiber } = yield* noting(Ev.pages(Transfer, options)).pipe(run);
      assert.strictEqual(yield* Effect.flip(Fiber.join(fiber)), answer);
    }),
  );
});
