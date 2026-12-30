import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { DateTime, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import type { Address, Hex } from "../../src/index.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { programs } from "../harness/page.ts";
import * as MockFetch from "../harness/mockFetch.ts";
import * as Service from "../harness/safeService.ts";
import { alice, nobody } from "./owners.ts";

// `server.ts` of `reference/safe/queue`, taken from the page, between a queue that asks it and Safe's
// service, played in memory.

const QUEUE = "https://api.safe.global/queue";
const TRANSACTIONS = "/api/v1/multisig-transactions";

const { safeQueue } = await Effect.runPromise(
  Effect.scoped(
    programs<{ readonly safeQueue: (request: Request, apiKey: string) => Promise<Response> }>(
      "reference/safe/queue",
      ["server.ts"],
    ),
  ),
);

const safe = `0x${"5a".repeat(20)}` as Address.Address;
const zero = `0x${"00".repeat(20)}` as Address.Address;

afterEach(() => void vi.unstubAllGlobals());

describe("reference/safe/queue, server.ts", () => {
  it.effect("adds the key to what a page asks, and lets nothing else through", () =>
    Effect.gen(function* () {
      const service = Service.make([alice.address]);
      // what the server asks is asked of the service
      const served = yield* FetchHttpClient.Fetch.pipe(Effect.provide(service.layer));
      vi.stubGlobal("fetch", served);
      // and what the page asks is asked of the server
      const Page = SafeQueue.at("https://example.com/safe").pipe(
        Layer.provide(
          MockFetch.over((input, init) => safeQueue(new Request(input as string, init), "the-key")),
        ),
      );

      const of = {
        safe,
        chainId: 1,
        fields: {
          to: nobody,
          value: 1n,
          data: "0x",
          operation: "call",
          safeTxGas: 0n,
          baseGas: 0n,
          gasPrice: 0n,
          gasToken: zero,
          refundReceiver: zero,
          nonce: 3,
        },
      } as const;
      const signature = (yield* Effect.promise(() =>
        alice.viem.signTypedData(Safe.typedData(of) as never),
      )) as Hex.Hex;
      const safeTxHash = yield* Safe.hash(of);
      yield* Effect.gen(function* () {
        yield* Safe.propose({
          ...of,
          safeTxHash,
          calls: [{ to: nobody, value: 1n, data: "0x", operation: "call" }],
          confirmations: [{ owner: alice.address, signature }],
          since: { block: 0n, nonce: 3 },
        });
        const queue = yield* SafeQueue.SafeQueue;
        const found = yield* queue.waiting({ safe, chainId: 1 });
        assert.deepStrictEqual(
          found.map((entry) => entry.safeTxHash),
          [safeTxHash],
        );
      }).pipe(Effect.provide(Page));

      assert.deepStrictEqual(
        service.received.map(({ method }) => method),
        ["POST", "GET"],
      );
      for (const { headers, path } of service.received) {
        assert.strictEqual(headers["authorization"], "Bearer the-key");
        assert.isTrue(path.startsWith(`${QUEUE}${TRANSACTIONS}`));
      }
      const other = yield* Effect.promise(() =>
        safeQueue(new Request("https://example.com/safe/api/v1/../../admin"), "the-key"),
      );
      assert.strictEqual(other.status, 404);
      assert.lengthOf(service.received, 2);
    }),
  );

  it.effect("passes on how long to wait after too many requests", () =>
    Effect.gen(function* () {
      vi.stubGlobal("fetch", () =>
        Promise.resolve(
          new Response("{}", { status: 429, headers: { "x-ratelimit-reset": "60" } }),
        ),
      );
      const Page = SafeQueue.at("https://example.com/safe").pipe(
        Layer.provide(
          MockFetch.over((input, init) => safeQueue(new Request(input as string, init), "the-key")),
        ),
      );
      const refused = yield* SafeQueue.SafeQueue.use((queue) =>
        Effect.flip(queue.waiting({ safe, chainId: 1 })),
      ).pipe(Effect.provide(Page));
      assert(refused.reason._tag === "RateLimited", refused.reason._tag);
      // a minute after now, which is 0 on the clock of a test
      assert.deepStrictEqual(refused.reason.retryAt, DateTime.makeUnsafe(60_000));
    }),
  );
});
