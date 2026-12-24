import { assert, describe, it } from "@effect/vitest";
import { Clock, Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { encodeErrorResult } from "viem";
import { type Address, Call, Connection, Transport } from "../../src/index.ts";
import { me } from "../call/cache/machines.ts";
import * as FakeNode from "../call/fakeNode.ts";
import * as FakeHttp from "../ens/fakeHttp.ts";
import { universal } from "../ens/names.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import * as Visitors from "./visitors.ts";

// `server.ts` of the guide `guides/ssr`, with nodes and gateways that do not answer. Under the
// clock of the test: how long a visitor waits is counted, and not waited for.

/** Where the names of `mainnet` are asked. */
const RESOLVER = "0xeeeeeeee14d718c2b47d9923deab1335e144eeee" as Address.Address;
const urls = { mainnet: "https://mainnet.test", base: "https://base.test" };

/** The two nodes of the server, and everything else: gateways that take a request and say nothing. */
const world = (options: { readonly gateways?: number; readonly silent?: boolean } = {}) => {
  const gateways = Array.from(
    { length: options.gateways ?? 0 },
    (_, i) => `https://slow${i}.test/{data}`,
  );
  const nodes = {
    [urls.mainnet]: FakeNode.make({
      chainId: 1,
      balance: 42n,
      contract: ({ to }) =>
        to === RESOLVER && gateways.length > 0
          ? {
              revert: encodeErrorResult({
                abi: universal,
                errorName: "OffchainLookup",
                args: [RESOLVER, gateways, "0x01", "0x12345678", "0x"],
              }),
            }
          : { revert: "0x" },
    }),
    [urls.base]: FakeNode.make({ chainId: 8453, balance: 42n }),
  };
  const http = FakeHttp.make(({ url, body }) => {
    const node = nodes[url.replace(/\/$/, "")];
    if (node === undefined || (options.silent && node === nodes[urls.mainnet])) return Effect.never;
    const { method, params } = body as { method: string; params: Transport.Params };
    return node.transport.request(method, params).pipe(
      Effect.map((value) => MockHttp.json(MockHttp.result(body as { id: unknown }, value))),
      Effect.catchTag("RpcError", ({ code, message, data }) =>
        Effect.succeed(MockHttp.json(MockHttp.error(body as { id: unknown }, code, message, data))),
      ),
    );
  });
  const asked = () => http.requests.filter(({ url }) => url.startsWith("https://slow")).length;
  return { http, asked };
};

/** The server of the guide, on the clock of the test. */
const server = (http: FakeHttp.FakeHttp) =>
  Effect.flatMap(Clock.Clock, (clock) =>
    Visitors.server(urls, Layer.merge(http.layer, Layer.succeed(Clock.Clock)(clock))),
  );

const visitor = (account: Address.Address, signal?: AbortSignal) => {
  const cookie = Connection.toCookie({
    status: "reconnecting",
    wallet: "io.metamask",
    accounts: [account],
    chainId: 1,
  });
  return new Request("https://example.com/", { headers: { cookie }, ...(signal && { signal }) });
};

/** How many seconds pass before something ends, and what it gave. */
const timed = Effect.fnUntraced(function* <A>(promise: () => Promise<A>) {
  const fiber = yield* Effect.forkChild(Effect.promise(promise));
  for (let seconds = 0; seconds <= 60; seconds++) {
    // the requests of these nodes are promises of the machine: the clock waits for them
    for (let turn = 0; turn < 20; turn++) yield* Effect.promise(() => new Promise(setImmediate));
    if (fiber.pollUnsafe() !== undefined) return { seconds, shown: yield* Fiber.join(fiber) };
    yield* TestClock.adjust("1 second");
  }
  return assert.fail("no page after a minute");
});

describe("guide: render on the server, when something does not answer", () => {
  it.effect("a name whose owner chose gateways that never answer costs one second", () =>
    Effect.gen(function* () {
      for (const gateways of [1, 6, 60]) {
        const { http, asked } = world({ gateways });
        const { load } = yield* server(http);
        const { seconds, shown } = yield* timed(() => load(visitor(me)));
        assert.strictEqual(seconds, 1);
        assert.strictEqual(asked(), 1);
        assert.deepStrictEqual(shown, {
          account: me,
          name: undefined,
          onMainnet: 42n,
          onBase: 42n,
        });
      }
    }),
  );

  it.effect("a mainnet that takes a request and never answers stops nobody", () =>
    Effect.gen(function* () {
      const { http } = world({ silent: true });
      const { load, runtime } = yield* server(http);
      // nobody is connected: nothing is asked
      const stranger = yield* timed(() => load(new Request("https://example.com/")));
      assert.deepStrictEqual(stranger, { seconds: 0, shown: undefined });
      assert.lengthOf(http.requests, 0);
      // a page that reads Base alone does not wait for mainnet, though the names are there
      const onBase = yield* timed(() =>
        runtime.runPromise(Call.balance(me).pipe(Transport.on(8453))),
      );
      assert.deepStrictEqual(onBase, { seconds: 0, shown: 42n });
      // and one that reads both has what Base says
      const { seconds, shown } = yield* timed(() => load(visitor(me)));
      assert.strictEqual(seconds, 1);
      assert.deepStrictEqual(shown, {
        account: me,
        name: undefined,
        onMainnet: undefined,
        onBase: 42n,
      });
    }),
  );

  it.effect("a visitor who left is not read for any more", () =>
    Effect.gen(function* () {
      const { http, asked } = world({ gateways: 6 });
      const { load } = yield* server(http);
      const gone = new AbortController();
      const { seconds, shown } = yield* timed(async () => {
        const page = load(visitor(me, gone.signal)).then(
          () => "sent",
          () => "left",
        );
        while (asked() === 0) await new Promise(setImmediate);
        gone.abort();
        return page;
      });
      assert.deepStrictEqual({ seconds, shown }, { seconds: 0, shown: "left" });
    }),
  );
});
