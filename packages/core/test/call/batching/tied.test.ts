import { assert, describe, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { type Address, Call, Eip1193, Erc20 } from "../../../src/index.ts";
import { staying } from "../../../src/internal/onChain.ts";
import { MockProvider } from "../../../src/testing.ts";
import * as FakeNode from "../fakeNode.ts";
import { TOKEN } from "../reads.ts";

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;

/** A wallet given for no chain, on chain 10, where every balance is 18. */
const onTen = () => {
  const node = FakeNode.make({ chainId: 10, contract: () => FakeNode.word(18) });
  const provider = MockProvider.make(
    ["eth_chainId", "eth_call", "eth_getCode", "eth_blockNumber", "eth_getBlockByNumber"].map(
      (method) => ({
        method,
        respond: (params: unknown) =>
          node.transport.request(method, params as ReadonlyArray<unknown>) as never,
      }),
    ),
  );
  const calls = () => provider.requests.filter(({ method }) => method === "eth_call").length;
  return { layer: Eip1193.layer(provider), calls };
};

describe("a Call.all of more calls than one request takes, through a wallet given for no chain", () => {
  const calls = Array.from({ length: 2500 }, (_, index) =>
    Erc20(TOKEN).balanceOf(`0x${(index + 1).toString(16).padStart(40, "0")}` as Address.Address),
  );

  it.effect.each([1, 2, 3])(
    "is of one chain: moved after request %i, it fails and mixes nothing",
    (last) =>
      Effect.gen(function* () {
        const one = FakeNode.make({ chainId: 1, length: 30, contract: () => FakeNode.word(6) });
        const ten = FakeNode.make({ chainId: 10, length: 40, contract: () => FakeNode.word(18) });
        let node = one;
        let answered = 0;
        const provider = MockProvider.make(
          ["eth_chainId", "eth_call", "eth_blockNumber"].map((method) => ({
            method,
            respond: (params: unknown) =>
              Effect.suspend(() =>
                Effect.tap(node.transport.request(method, params as ReadonlyArray<unknown>), () =>
                  Effect.sync(() => {
                    if (method !== "eth_chainId" && ++answered === last) node = ten;
                  }),
                ),
              ) as never,
          })),
        );
        const error = yield* Effect.flip(Call.all(calls)).pipe(
          Effect.provide(Eip1193.layer(provider)),
        );
        assert.deepStrictEqual((error as { readonly reason?: unknown }).reason, {
          _tag: "WrongChain",
          expected: 1,
          actual: 10,
        });
      }),
  );
});

describe("reads issued together through a wallet given for no chain", () => {
  const free = Effect.result(Erc20(TOKEN).balanceOf(alice));
  // what a wait, or the status of a transaction of a Safe, asks of chain 1
  const tied = Effect.result(staying(1)(Erc20(TOKEN).balanceOf(bob)));
  const reasonOf = (read: Result.Result<bigint, any>) =>
    Result.isSuccess(read) ? read.success : read.failure.reason._tag;

  it.effect("one about a chain the wallet left fails, whatever leaves beside it", () =>
    Effect.gen(function* () {
      const before = yield* Effect.all([free, tied], { concurrency: "unbounded" });
      const after = yield* Effect.all([tied, free], { concurrency: "unbounded" });
      assert.deepStrictEqual(before.map(reasonOf), [18n, "WrongChain"]);
      assert.deepStrictEqual(after.map(reasonOf), ["WrongChain", 18n]);
    }).pipe(Effect.provide(onTen().layer)),
  );

  it.effect("those about one chain leave together, and so do the others", () =>
    Effect.gen(function* () {
      const { layer, calls } = onTen();
      yield* Effect.all([free, tied, free, tied], { concurrency: "unbounded" }).pipe(
        Effect.provide(layer),
      );
      assert.strictEqual(calls(), 2);
    }),
  );
});
