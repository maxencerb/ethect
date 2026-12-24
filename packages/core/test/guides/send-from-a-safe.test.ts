import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import type { Address, Hex } from "../../src/index.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import * as Service from "../harness/safeService.ts";
import { alice, nobody } from "../safe/owners.ts";

// `server.ts` of the guide `guides/send-from-a-safe`, as the page has it, between a queue that asks it
// and Safe's service, played in memory.

const QUEUE = "https://api.safe.global/queue";
const TRANSACTIONS = "/api/v1/multisig-transactions";

async function safeQueue(request: Request, apiKey: string): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const path = pathname.replace(/^\/safe/, "");
  if (!path.startsWith(TRANSACTIONS)) return new Response(null, { status: 404 });
  const answer = await fetch(`${QUEUE}${path}${search}`, {
    method: request.method,
    headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
    ...(request.method === "POST" && { body: await request.text() }),
  });
  const reset = answer.headers.get("x-ratelimit-reset");
  return new Response(answer.body, {
    status: answer.status,
    headers: reset === null ? {} : { "x-ratelimit-reset": reset },
  });
}

const safe = `0x${"5a".repeat(20)}` as Address.Address;
const zero = `0x${"00".repeat(20)}` as Address.Address;

afterEach(() => void vi.unstubAllGlobals());

describe("guides/send-from-a-safe, server.ts", () => {
  it.effect("adds the key to what a page asks, and lets nothing else through", () =>
    Effect.gen(function* () {
      const service = Service.make([alice.address]);
      // what the server asks is asked of the service
      vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
        Effect.gen(function* () {
          const method = init.method === "POST" ? "POST" : "GET";
          const response = yield* HttpClient.execute(
            HttpClientRequest.make(method)(url, {
              headers: init.headers as Record<string, string>,
            }).pipe(
              typeof init.body === "string"
                ? HttpClientRequest.bodyText(init.body, "application/json")
                : (request) => request,
            ),
          );
          return new Response(yield* response.text, { status: response.status });
        }).pipe(Effect.provide(service.layer), Effect.runPromise),
      );
      // and what the page asks is asked of the server
      const Page = SafeQueue.layer({
        url: "https://example.com/safe",
        apiKey: Redacted.make("never-sent"),
      }).pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(
          Layer.succeed(FetchHttpClient.Fetch)((input, init) =>
            safeQueue(new Request(input as string, init), "the-key"),
          ),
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
      const Page = SafeQueue.layer({ url: "https://example.com/safe" }).pipe(
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(
          Layer.succeed(FetchHttpClient.Fetch)((input, init) =>
            safeQueue(new Request(input as string, init), "the-key"),
          ),
        ),
      );
      const refused = yield* SafeQueue.SafeQueue.use((queue) =>
        Effect.flip(queue.waiting({ safe, chainId: 1 })),
      ).pipe(Effect.provide(Page));
      assert(refused.reason._tag === "RateLimited", refused.reason._tag);
      assert.isDefined(refused.reason.retryAt);
    }),
  );
});
