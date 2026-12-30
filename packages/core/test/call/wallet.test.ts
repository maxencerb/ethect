import { assert, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Abi, type Address, Call, Eip1193, Erc20, Fn } from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";
import * as FakeNode from "./fakeNode.ts";
import { TOKEN } from "./reads.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;

it.effect.each(["direct", "from", "creation", "chainId"])(
  "Call.all refuses answers from two chains when calls leave separately (%s)",
  (how) =>
    Effect.gen(function* () {
      let id = 1;
      const provider = MockProvider.make([
        { method: "eth_chainId", respond: () => Effect.succeed(`0x${id.toString(16)}`) },
        {
          method: "eth_call",
          respond: () => {
            const answer = FakeNode.word(id === 1 ? 6 : 18);
            id = 10;
            return Effect.succeed(answer);
          },
        },
      ]);
      const reader =
        how === "direct" || how === "chainId"
          ? Layer.merge(Eip1193.bare(provider), Call.direct)
          : Eip1193.layer(provider);
      const token = Erc20(TOKEN);
      const calls = [
        token.balanceOf(alice),
        how === "chainId"
          ? Call.chainId
          : how === "creation"
            ? Call.raw({ data: "0x00" })
            : token.balanceOf(bob),
      ];
      const read = Call.all(calls, how === "from" ? { from: alice } : {});
      const error = yield* Effect.flip(read).pipe(Effect.provide(reader));
      assert.deepStrictEqual((error as { readonly reason?: unknown }).reason, {
        _tag: "WrongChain",
        expected: 1,
        actual: 10,
      });
    }),
);

it.effect("Call.all keeps the chain when Fn.firstOf asks another function in turn", () =>
  Effect.gen(function* () {
    const first = Fn.view("first", { outputs: Abi.uint256 });
    const next = Fn.view("next", { outputs: Abi.uint256 });
    const value = Fn.firstOf([first, next], { ask: "inTurn" });
    let id = 1;
    const provider = MockProvider.make([
      { method: "eth_chainId", respond: () => Effect.succeed(`0x${id.toString(16)}`) },
      {
        method: "eth_call",
        accepts: (params) =>
          (params as [{ to: string }])[0].to.toLowerCase() === TOKEN.toLowerCase(),
        respond: (params) => {
          const [{ data }] = params as [{ data: string }];
          const answer = data === first.selector ? "0x" : FakeNode.word(id === 1 ? 6 : 18);
          if (data === first.selector) id = 10;
          return Effect.succeed(answer);
        },
      },
    ]);
    const read = Call.all([Erc20(TOKEN).balanceOf(alice), value().at(TOKEN)]);
    const error = yield* Effect.flip(read).pipe(Effect.provide(Eip1193.layer(provider)));
    assert.deepStrictEqual((error as { readonly reason?: unknown }).reason, {
      _tag: "WrongChain",
      expected: 1,
      actual: 10,
    });
  }),
);

it.effect("a Call.all kept by hash asks the wallet nothing, even on Call.direct", () =>
  Effect.gen(function* () {
    const provider = MockProvider.make([
      { method: "eth_chainId", respond: () => Effect.succeed("0x1") },
      { method: "eth_call", respond: () => Effect.succeed(FakeNode.word(6)) },
    ]);
    const block = { blockHash: `0x${"b1".repeat(32)}` as const };
    const token = Erc20(TOKEN);
    const read = Call.all([token.balanceOf(alice), token.balanceOf(bob)], { block });
    yield* Effect.gen(function* () {
      assert.deepStrictEqual(yield* read, [6n, 6n]);
      const sent = provider.requests.length;
      assert.deepStrictEqual(yield* read, [6n, 6n]);
      assert.deepStrictEqual(provider.requests.slice(sent), []);
    }).pipe(Effect.provide(Layer.merge(Eip1193.bare(provider), Call.direct)));
  }),
);
