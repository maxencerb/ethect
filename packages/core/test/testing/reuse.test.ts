/** What a node is asked between two tests, and what makes it one that is not given again. */
import { afterEach, describe, vi } from "vite-plus/test";
import { assert, it } from "@effect/vitest";
import { type Duration, Effect, FileSystem, Layer } from "effect";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { TestClock } from "effect/testing";
import { reused } from "../../src/testing/reuse.ts";

afterEach(() => vi.unstubAllGlobals());

const Platform = Layer.mergeAll(FileSystem.layerNoop({}), Layer.mock(ChildProcessSpawner)({}));

/** An anvil that is a list of answers. Each start is another one. */
const fake = (answers: Readonly<Record<string, () => unknown>>) => {
  const asked: Array<{ readonly method: string; readonly params: ReadonlyArray<unknown> }> = [];
  let started = 0;
  let heard: (line: string) => void = () => {};
  vi.stubGlobal("fetch", async (_url: unknown, init: { readonly body: unknown }) => {
    const { id, method, params } = await new Response(init.body as string).json();
    asked.push({ method, params });
    heard(method);
    const quiet: Record<string, unknown> = {
      txpool_status: { pending: "0x0", queued: "0x0" },
      anvil_getAutomine: true,
      eth_blockNumber: "0x0",
      eth_chainId: "0x7a69",
      anvil_setTime: 0,
      web3_sha3: `0x${"00".repeat(32)}`,
    };
    const result = answers[method]?.() ?? quiet[method] ?? null;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id, result }), {
      headers: { "content-type": "application/json" },
    });
  });
  const lease = (startTimeout: Duration.Input) =>
    reused({ startTimeout }, (_options, listen) =>
      Effect.sync(() => {
        started += 1;
        heard = listen;
        return { httpUrl: "http://127.0.0.1:1", wsUrl: "ws://127.0.0.1:1", ipcPath: "/dev/null" };
      }),
    ).pipe(Effect.scoped, Effect.provide(Platform));
  return { asked, lease, starts: () => started };
};

describe("a node between two tests", () => {
  it.live("is reset once nothing is mined any more, then given the time of the machine", () =>
    Effect.gen(function* () {
      let looks = 0;
      const { asked, lease, starts } = fake({
        txpool_status: () => ({ pending: looks++ < 2 ? "0x1" : "0x0", queued: "0x0" }),
      });
      yield* lease("40 seconds");
      yield* lease("40 seconds");
      assert.strictEqual(starts(), 1);
      const methods = asked.map(({ method }) => method);
      const reset = methods.indexOf("anvil_reset");
      assert.strictEqual(methods.slice(0, reset).filter((it) => it === "txpool_status").length, 3);
      const setTime = methods.indexOf("anvil_setTime");
      assert.isAbove(setTime, reset);
      const [seconds] = asked[setTime]!.params;
      assert.closeTo(Number(seconds), Date.now() / 1000, 5);
    }),
  );

  it.live("is not given when something came in after the reset", () =>
    Effect.gen(function* () {
      const block = fake({ eth_blockNumber: () => "0x1" });
      yield* block.lease("41 seconds");
      yield* block.lease("41 seconds");
      assert.strictEqual(block.starts(), 2);
      let isReset = false;
      const waiting = fake({
        anvil_reset: () => void (isReset = true),
        txpool_status: () => ({ pending: "0x0", queued: isReset ? "0x1" : "0x0" }),
      });
      yield* waiting.lease("42 seconds");
      yield* waiting.lease("42 seconds");
      assert.strictEqual(waiting.starts(), 2);
    }),
  );

  it.effect("waits on the clock of the machine, whatever the one of the test", () =>
    Effect.gen(function* () {
      let looks = 0;
      const { lease, starts } = fake({
        txpool_status: () => ({ pending: looks++ < 2 ? "0x1" : "0x0", queued: "0x0" }),
      });
      yield* lease("43 seconds");
      yield* lease("43 seconds");
      assert.strictEqual(starts(), 1);
    }).pipe(Effect.provide(TestClock.layer())),
  );

  it.live("is found by a time that is a bigint, and one written in another way", () =>
    Effect.gen(function* () {
      const { lease, starts } = fake({});
      yield* lease(44_000_000_000n);
      yield* lease("44 seconds");
      assert.strictEqual(starts(), 1);
    }),
  );
});
