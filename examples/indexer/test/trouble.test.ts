import { assert, describe, layer } from "@effect/vitest";
import { Effect, Layer, Redacted, Ref } from "effect";
import { SqlError } from "effect/sql";
import { FetchHttpClient } from "effect/http";
import { RpcError, Transport, TransportError } from "@ethect/core";
import { AnvilNode } from "@ethect/core/testing";
import { eventually, Local } from "@ethect/examples-devnet";
import { Indexer } from "../src/Indexer.ts";
import type { Source } from "../src/source.ts";
import { Store } from "../src/Store.ts";
import {
  ALICE,
  amountsBecome,
  first,
  indexing,
  mint,
  temporaryDatabase,
  token,
} from "./support.ts";

/**
 * Asks `before` ahead of each `eth_getLogs`, with how many blocks it is for: it fails in place of
 * the node. The blocks next to the head are asked for one by one, by their hash.
 */
const logs = (before: (blocks: number) => Effect.Effect<void, Transport.Error>) =>
  Transport.wrap({
    request: (request, next) => {
      const [filter] = (request.params ?? []) as [{ fromBlock?: string; toBlock?: string }?];
      if (request.method !== "eth_getLogs") return next(request);
      const blocks =
        filter?.fromBlock === undefined ? 1 : Number(filter.toBlock) - Number(filter.fromBlock) + 1;
      return Effect.andThen(before(blocks), next(request));
    },
  });

const through = (wrap: Transport.Wrap) =>
  Effect.map(AnvilNode.AnvilNode, ({ httpUrl }) =>
    Transport.chains([first.pipe(Transport.http(httpUrl), wrap)]),
  ).pipe(Layer.unwrap, Layer.provide(FetchHttpClient.layer));

layer(Local.chain(first), { buildPerTest: true, excludeTestServices: true })(
  "a node in trouble",
  (it) => {
    it.effect("says that a node is down, in words of its own", () =>
      Effect.gen(function* () {
        const url = Redacted.make("http://127.0.0.1:1/v2/a-secret");
        const Down = Transport.chains([first.pipe(Transport.http(url))]).pipe(
          Layer.provide(FetchHttpClient.layer),
        );
        const usdc = { chainId: first.id, address: ALICE, fromBlock: 0n };
        yield* Effect.gen(function* () {
          const { status } = yield* Indexer;
          const sources = yield* status.pipe(eventually(([source]) => source?.error !== undefined));
          assert.strictEqual(sources[0]?.error, "The node is away or busy");
        }).pipe(
          Effect.provide(indexing([usdc], yield* temporaryDatabase).pipe(Layer.provide(Down))),
        );
      }),
    );

    it.effect("says that a source stopped by a bug is stuck, and goes on with the others", () =>
      Effect.gen(function* () {
        const usdc = yield* token;
        const broken = { chainId: first.id, address: ALICE, fromBlock: 0n };
        yield* mint(usdc, ALICE, 1n);
        const Buggy = Layer.effect(Store)(
          Effect.map(Store, (store) => ({
            ...store,
            ends: (source: Source) =>
              source === broken ? Effect.die("a bug") : store.ends(source),
          })),
        ).pipe(Layer.provide(Store.layer(yield* temporaryDatabase)));
        yield* Effect.gen(function* () {
          const { status } = yield* Indexer;
          const [stuck] = yield* status.pipe(eventually(([source]) => source?.error !== undefined));
          assert.strictEqual(stuck?.error, "Something fails on our side");
          yield* mint(usdc, ALICE, 2n);
          yield* amountsBecome(1, 2);
        }).pipe(
          Effect.provide(Indexer.layer([broken, usdc]).pipe(Layer.provideMerge(Buggy))),
          Transport.on(first),
        );
      }),
    );
  },
);

describe.runIf(process.env["NIGHT"])("at night", () => {
  layer(Local.chain(first), { buildPerTest: true, excludeTestServices: true })(
    "a node in trouble",
    (it) => {
      it.effect("reads a long past from a node that takes ten blocks at a time", () =>
        Effect.gen(function* () {
          const usdc = yield* token;
          // the last 16 blocks are read one by one: two ranges of ten come before them
          const values = Array.from({ length: 40 }, (_, i) => i + 1);
          for (const value of values) yield* mint(usdc, ALICE, BigInt(value));
          const ranges = yield* Ref.make(0);
          const Picky = through(
            logs((blocks) =>
              blocks > 10
                ? Effect.fail(
                    RpcError.fromWire({
                      code: -32005,
                      message: "query exceeds max block range of 10",
                    }),
                  )
                : Ref.update(ranges, (count) => (blocks > 1 ? count + 1 : count)),
            ),
          );
          yield* amountsBecome(...values).pipe(
            Effect.provide(indexing([usdc], yield* temporaryDatabase).pipe(Layer.provide(Picky))),
          );
          assert.isAtLeast(yield* Ref.get(ranges), 2);
        }),
      );

      it.effect("waits for a node that answers 429, says so, and goes on", () =>
        Effect.gen(function* () {
          const usdc = yield* token;
          yield* mint(usdc, ALICE, 1n);
          const busy = yield* Ref.make(true);
          const Limited = through(
            logs(() =>
              Effect.flatMap(Ref.get(busy), (is) =>
                is
                  ? Effect.fail(
                      new TransportError.TransportError({
                        reason: { _tag: "HttpStatus", status: 429, body: "slow down" },
                        message: "The node answered with HTTP status 429",
                      }),
                    )
                  : Effect.void,
              ),
            ),
          );
          yield* Effect.gen(function* () {
            const { status } = yield* Indexer;
            const [stuck] = yield* status.pipe(
              eventually(([source]) => source?.error !== undefined),
            );
            assert.strictEqual(stuck?.error, "The node is away or busy");
            yield* Ref.set(busy, false);
            yield* amountsBecome(1);
            const [fine] = yield* status;
            assert.isUndefined(fine?.error);
          }).pipe(
            Effect.provide(indexing([usdc], yield* temporaryDatabase).pipe(Layer.provide(Limited))),
          );
        }),
      );

      it.effect("reads a page again when it could not be saved", () =>
        Effect.gen(function* () {
          const usdc = yield* token;
          yield* mint(usdc, ALICE, 1n);
          let full = true;
          const Full = Layer.effect(Store)(
            Effect.map(Store, (store) => ({
              ...store,
              save: (...args: Parameters<typeof store.save>) =>
                full
                  ? new SqlError.SqlError({
                      reason: new SqlError.UnknownError({ cause: "", message: "the disk is full" }),
                    })
                  : store.save(...args),
            })),
          ).pipe(Layer.provide(Store.layer(yield* temporaryDatabase)));
          yield* Effect.gen(function* () {
            const { status } = yield* Indexer;
            const [stuck] = yield* status.pipe(
              eventually(([source]) => source?.error !== undefined),
            );
            assert.strictEqual(stuck?.error, "The database fails");
            full = false;
            yield* amountsBecome(1);
          }).pipe(
            Effect.provide(
              Indexer.layer([usdc]).pipe(
                Layer.provideMerge(Full),
                Layer.provide(through(logs(() => Effect.void))),
              ),
            ),
          );
        }),
      );
    },
  );
});
