import { NodeServices } from "@effect/platform-node";
import { assert, layer } from "@effect/vitest";
import { Block, RpcError, Transport, TransportError } from "@ethect/core";
import { AnvilNode, TestSigner } from "@ethect/core/testing";
import { Effect, Layer, Redacted, Ref } from "effect";
import { FetchHttpClient } from "effect/http";
import { Indexer } from "../src/Indexer.ts";
import { node } from "../src/node.ts";
import {
  ALICE,
  amountsBecome,
  eventually,
  first,
  indexing,
  mint,
  temporaryDatabase,
  token,
} from "./support.ts";

/** One fresh node, that the tests reach as it is, and the indexer in a worse way. */
const OneNode = Layer.effect(AnvilNode.AnvilNode)(AnvilNode.make()).pipe(
  Layer.provide(NodeServices.layer),
);
const Direct = Effect.map(AnvilNode.AnvilNode, ({ httpUrl }) =>
  Transport.layer(node(first, httpUrl)),
).pipe(Layer.unwrap, Layer.provide(FetchHttpClient.layer));

const Test = Layer.mergeAll(
  Direct,
  TestSigner.layer({ unattended: true }),
  Layer.succeed(Block.Interval)("20 millis"),
).pipe(Layer.provideMerge(OneNode));

/** Asks `before` ahead of each `eth_getLogs` for a range: it fails in place of the node. */
const logs = (before: (blocks: number) => Effect.Effect<void, Transport.Error>) =>
  Transport.wrap({
    request: (request, next) => {
      const [filter] = (request.params ?? []) as [{ fromBlock?: string; toBlock?: string }?];
      if (request.method !== "eth_getLogs" || filter?.fromBlock === undefined) return next(request);
      const blocks = Number(filter.toBlock) - Number(filter.fromBlock) + 1;
      return Effect.andThen(before(blocks), next(request));
    },
  });

const through = (wrap: Transport.Wrap) =>
  Effect.map(AnvilNode.AnvilNode, ({ httpUrl }) =>
    Transport.chains([first.pipe(Transport.http(httpUrl), wrap)]),
  ).pipe(Layer.unwrap, Layer.provide(FetchHttpClient.layer));

layer(Test, { buildPerTest: true, excludeTestServices: true })("a node in trouble", (it) => {
  it.effect("reads a long past from a node that takes ten blocks at a time", () =>
    Effect.gen(function* () {
      const usdc = yield* token;
      const values = Array.from({ length: 25 }, (_, i) => i + 1);
      for (const value of values) yield* mint(usdc, ALICE, BigInt(value));
      const accepted = yield* Ref.make(0);
      const Picky = through(
        logs((blocks) =>
          blocks > 10
            ? Effect.fail(
                RpcError.fromWire({
                  code: -32005,
                  message: "query exceeds max block range of 10",
                }),
              )
            : Ref.update(accepted, (count) => count + 1),
        ),
      );
      yield* amountsBecome(...values).pipe(
        Effect.provide(indexing([usdc], yield* temporaryDatabase).pipe(Layer.provide(Picky))),
      );
      assert.isAtLeast(yield* Ref.get(accepted), 3);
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
        const [stuck] = yield* status.pipe(eventually(([source]) => source?.error !== undefined));
        assert.include(stuck?.error, "429");
        yield* Ref.set(busy, false);
        yield* amountsBecome(1);
        const [fine] = yield* status;
        assert.isUndefined(fine?.error);
      }).pipe(
        Effect.provide(indexing([usdc], yield* temporaryDatabase).pipe(Layer.provide(Limited))),
      );
    }),
  );

  it.effect("never shows the URL of a node that is down", () =>
    Effect.gen(function* () {
      const url = Redacted.make("http://127.0.0.1:1/v2/marker-of-a-secret");
      const Down = Transport.chains([node(first, url)]).pipe(Layer.provide(FetchHttpClient.layer));
      const usdc = { chainId: first.id, address: ALICE, fromBlock: 0n };
      yield* Effect.gen(function* () {
        const { status } = yield* Indexer;
        const sources = yield* status.pipe(eventually(([source]) => source?.error !== undefined));
        assert.isString(sources[0]?.error);
        assert.notInclude(String(sources[0]?.error), "marker");
      }).pipe(Effect.provide(indexing([usdc], yield* temporaryDatabase).pipe(Layer.provide(Down))));
    }),
  );
});
