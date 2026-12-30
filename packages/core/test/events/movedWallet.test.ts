import { assert, describe, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Result } from "effect";
import { Block, Eip1193, Erc20, Ev } from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";
import * as MockNode from "./mockNode.ts";
import { noting, poll } from "./unit.ts";

const { Transfer } = Erc20;
const address = MockNode.token;

const methods = [
  "eth_chainId",
  "eth_blockNumber",
  "eth_getBlockByNumber",
  "eth_getBlockByHash",
  "eth_getLogs",
  "eth_newFilter",
  "eth_getFilterChanges",
  "eth_uninstallFilter",
];

/**
 * A wallet on chain 1, which its user moves to chain 10 with no word: `move` does it at once, and
 * `moveAfter` once it answered as many requests of a method. The two chains share no block but
 * the first, and have a token at the same address.
 */
const wallet = (length = 12) => {
  const one = MockNode.make({ length: 10, chainId: 1 });
  const ten = MockNode.make({ length, chainId: 10 });
  ten.reorg(length - 1);
  let node = one;
  let left: { readonly method: string; count: number } | undefined;
  const move = () => void (node = ten);
  const provider = MockProvider.make(
    methods.map((method) => ({
      method,
      respond: (params: unknown) =>
        Effect.suspend(() =>
          Effect.tap(node.transport.request(method, params as ReadonlyArray<unknown>), () =>
            Effect.sync(() => {
              if (left?.method === method && --left.count === 0) move();
            }),
          ),
        ) as never,
    })),
  );
  return {
    one,
    ten,
    move,
    moveAfter: (method: string, count: number) => void (left = { method, count }),
    provided: Effect.provide(
      Layer.merge(Eip1193.layer(provider), Layer.succeed(Block.Interval)("1 second")),
    ),
  };
};

const wrongChain = { _tag: "WrongChain", expected: 1, actual: 10 } as const;
const reasonOf = (error: object) => ("reason" in error ? error.reason : undefined);

describe("events through a wallet given for no chain, which its user moves to another one", () => {
  for (const filters of ["kept", "none"] as const) {
    it.effect(`Ev.watch gives none of the next chain, with filters: ${filters}`, () =>
      Effect.gen(function* () {
        const { one, ten, move, provided } = wallet();
        one.limits.filters = ten.limits.filters = filters;
        yield* Effect.gen(function* () {
          const { seen, has, fiber } = yield* noting(Ev.watch(Transfer, { address }));
          yield* poll;
          one.emit();
          yield* poll;
          yield* has(1);
          move();
          ten.emit(2);
          yield* poll;
          yield* poll;
          const end = fiber.pollUnsafe();
          // the payment of chain 1 is not taken back, and those of chain 10 are none
          assert.deepStrictEqual(
            seen.map(({ value, log }) => [value, log.removed]),
            [[1n, false]],
          );
          assert.isDefined(end);
          const error = yield* Effect.flip(end!);
          assert.deepStrictEqual(reasonOf(error), wrongChain);
        }).pipe(provided);
      }),
    );
  }

  it.effect("Ev.pages replaces no page with one of the next chain", () =>
    Effect.gen(function* () {
      const { one, ten, move, provided } = wallet();
      yield* Effect.gen(function* () {
        const pages = Ev.pages(Transfer, { address, fromBlock: 0n });
        const { seen, has, fiber } = yield* noting(pages);
        yield* has(1);
        one.emit();
        yield* poll;
        yield* has(2);
        move();
        ten.emit(2);
        yield* poll;
        yield* poll;
        assert.deepStrictEqual(
          seen.map(({ fromBlock, toBlock, replaces }) => [fromBlock, toBlock, replaces]),
          [
            [0n, 9n, false],
            [10n, 10n, false],
          ],
        );
        const end = fiber.pollUnsafe();
        assert.isDefined(end);
        assert.deepStrictEqual(reasonOf(yield* Effect.flip(end!)), wrongChain);
      }).pipe(provided);
    }),
  );

  it.effect("Ev.logs does not put the logs of two chains in one array", () =>
    Effect.gen(function* () {
      const { one, ten, moveAfter, provided } = wallet();
      one.emit();
      ten.emit(2);
      one.limits.maxRange = ten.limits.maxRange = 6;
      one.limits.refusal = ten.limits.refusal = "query exceeds max block range 6";
      // the range is refused, a first piece is read, and the wallet moves
      moveAfter("eth_getLogs", 1);
      const read = yield* Effect.result(Ev.logs(Transfer, { address, fromBlock: 0n })).pipe(
        provided,
      );
      assert.isTrue(Result.isFailure(read));
      if (Result.isFailure(read)) assert.deepStrictEqual(reasonOf(read.failure), wrongChain);
    }),
  );

  it.effect("Block.at does not look for a time on two chains", () =>
    Effect.gen(function* () {
      const { moveAfter, provided } = wallet(200);
      moveAfter("eth_getBlockByNumber", 2);
      const found = yield* Effect.result(Block.at(DateTime.makeUnsafe(50_000))).pipe(provided);
      assert.isTrue(Result.isFailure(found));
      if (Result.isFailure(found)) assert.deepStrictEqual(reasonOf(found.failure), wrongChain);
    }),
  );

  it.effect("each starts on the chain the wallet is on by then", () =>
    Effect.gen(function* () {
      const { ten, move, provided } = wallet();
      ten.emit(2);
      move();
      const events = yield* Ev.logs(Transfer, { address, fromBlock: 0n }).pipe(provided);
      assert.deepStrictEqual(
        events.map(({ value }) => value),
        [1n, 2n],
      );
    }),
  );
});
