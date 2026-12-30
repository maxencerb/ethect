import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { base, mainnet } from "../../src/chains.ts";
import { type Address, Call, Chain, Erc20, Transport } from "../../src/index.ts";
import { callsOf } from "../call/aggregates.ts";
import * as FakeNode from "../call/fakeNode.ts";

/** Where a chain of its own has Multicall3. */
const ELSEWHERE = "0x00000000000000000000000000000000000e15e3" as Address.Address;
const TOKEN = "0x5fbdb2315678afecb367f032d93f642f64180aa3" as Address.Address;
const OWNER = "0x00000000000000000000000000000000000000aa" as Address.Address;

const moved = {
  ...base,
  rpc: { http: ["https://base.example"] },
  explorers: [{ name: "Mine", url: "https://explorer.example" }],
  contracts: { ...base.contracts, multicall3: { address: ELSEWHERE, blockCreated: 5n } },
};

const reads = Effect.all(
  [Call.blockNumber, Call.balance(OWNER), Erc20(TOKEN).balanceOf(OWNER)] as const,
  { concurrency: "unbounded" },
);

/** Runs `effect` on Base with its Multicall3 at another address, which alone answers of the state. */
const onMoved = <A, E>(effect: Effect.Effect<A, E, Transport.Transport | Call.Reader>) => {
  const node = FakeNode.make({
    chainId: base.id,
    contract: ({ to, data, block }) => {
      if (to === TOKEN) return FakeNode.word(7);
      if (to !== ELSEWHERE) return "0x";
      return FakeNode.word(data.startsWith("0x42cbb15c") ? block : 11);
    },
  });
  const layer = Transport.layer(
    moved.pipe(Transport.fromLayer(Layer.succeed(Transport.Transport)(node.transport))),
  );
  return Effect.map(Effect.provide(effect, layer), (value) => ({
    value,
    aggregates: callsOf(node).filter(({ calls }) => calls !== undefined),
  }));
};

describe("a chain made of another", () => {
  it.effect("has its merged reads asked where its Multicall3 is, those of the state too", () =>
    Effect.gen(function* () {
      const { value, aggregates } = yield* onMoved(reads);
      assert.deepStrictEqual(value, [9n, 11n, 7n]);
      assert.deepStrictEqual(
        aggregates.map(({ to, calls, placed }) => ({ to, calls, placed })),
        [{ to: ELSEWHERE, calls: [ELSEWHERE, ELSEWHERE, TOKEN], placed: false }],
      );
    }),
  );

  it.effect("has the code placed at that address before the block it was deployed in", () =>
    Effect.gen(function* () {
      const { value, aggregates } = yield* onMoved(reads.pipe(Call.block(4n)));
      assert.deepStrictEqual(value, [4n, 11n, 7n]);
      assert.isAbove(aggregates.length, 0);
      for (const { to, placed } of aggregates) {
        assert.deepStrictEqual([to, placed], [ELSEWHERE, true]);
      }
    }),
  );

  it("keeps the fields that are not written again, its type and `pipe`", () => {
    assert.strictEqual(moved.id, base.id);
    assert.strictEqual(moved.opStack, base.opStack);
    expectTypeOf(moved).toExtend<Chain.OpStack>();
    expectTypeOf({ ...mainnet, name: "Mine" }).toExtend<Chain.Chain>();
    // `Chain.make` gives the same chain, with the short type
    expectTypeOf(Chain.make(moved)).toEqualTypeOf<Chain.OpStack>();
    assert.deepStrictEqual<Chain.Chain>(Chain.make(moved), moved);

    const connected = moved.pipe(Transport.http());
    assert.strictEqual(connected.explorers?.[0]?.name, "Mine");
    // changed once it has its node, it has it still
    const renamed = { ...connected, name: "Mine" };
    expectTypeOf(Transport.layer(renamed)).toEqualTypeOf(Transport.layer(connected));
    assert.strictEqual(renamed.transport, connected.transport);
    // and is given another one
    const again = renamed.pipe(Transport.http("https://other.example"));
    assert.strictEqual(again.name, "Mine");
    assert.notStrictEqual(again.transport, connected.transport);
  });
});
