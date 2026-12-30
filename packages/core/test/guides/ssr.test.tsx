import { assert, describe, it, vi } from "@effect/vitest";
import { Cache, Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import type { ComponentType } from "react";
import { encodeAbiParameters, toFunctionSelector } from "viem";
import { mainnet } from "../../src/chains.ts";
import { Address, Call, Connection, Erc20, type Hash, Transport } from "../../src/index.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { machine, ran, token, wire } from "../call/cache/machines.ts";
import * as FakeNode from "../call/fakeNode.ts";
import { environment, programs } from "../harness/page.ts";
import { browser } from "./browser.ts";
import { eventually } from "./ethect.ts";

// The files of `guides/ssr`, taken from the page: the HTML that its server writes, then the same page
// taken over by React in a browser, with the wallet of the test in it. The two sides have a node each,
// behind the `fetch` of the platform. They share a process here, so the memories of the token are
// emptied before the other starts: the browser knows what the server read because it was sent.

const SECRET = "https://node.test/v2/a-key-nobody-may-see";

/** The chain of the page, with a block every second, so that a test does not wait for mainnet's. */
const CHAINS = `
  import { Duration } from "effect";
  import { mainnet as real } from "../../../src/chains.ts";
  import { Chain } from "../../../src/index.ts";
  export const mainnet = Chain.make({ ...real, blockTime: Duration.seconds(1) });
`;

const [alice, bob] = TestSigner.accounts;
const ALICE = `${Address.checksum(alice)}: 1 USDC`;
const BOB = `${Address.checksum(bob)}: 2 USDC`;

/** Alice has 1 USDC, Bob has 2. */
const holds =
  (symbol = "USDC") =>
  (asked: FakeNode.Asked): FakeNode.Answer => {
    if (asked.data === toFunctionSelector("symbol()"))
      return encodeAbiParameters([{ type: "string" }], [symbol]);
    if (!asked.data.startsWith(toFunctionSelector("balanceOf(address)"))) return token(asked);
    const units = asked.data.includes(alice.slice(2).toLowerCase()) ? 1n : 2n;
    return encodeAbiParameters([{ type: "uint256" }], [units * 10n ** 6n]);
  };

/** The cookie of a visitor who connected this account before. */
const cookieOf = (account: Address.Address) =>
  Connection.toCookie({
    _tag: "Reconnecting",
    wallet: "io.test",
    accounts: [account],
    chainId: 1,
  }).split(";")[0]!;

interface Props {
  readonly initial: Connection.State;
  readonly sent?: { readonly shown: string; readonly cache: Call.Dehydrated };
}

/** The node of the server and the one of the browser, behind `fetch`. */
const nodes = (
  options: {
    readonly symbol?: string;
    readonly silent?: boolean;
    /** The environment of the server. */
    readonly variables?: Readonly<Record<string, string>>;
  } = {},
) =>
  Effect.gen(function* () {
    const contract = holds(options.symbol);
    const ofServer = FakeNode.make({ chainId: 1, contract });
    const ofBrowser = FakeNode.make({ chainId: 1, contract });
    const answer = async (url: string, init: { readonly body: BodyInit }) => {
      const isServer = url.startsWith(SECRET);
      if (isServer && options.silent) return new Promise<Response>(() => {});
      const { id, method, params } = await new Response(init.body).json();
      const node = isServer ? ofServer : ofBrowser;
      return Effect.runPromise(
        node.transport.request(method, params).pipe(
          Effect.map((result) => Response.json({ jsonrpc: "2.0", id, result })),
          Effect.catchTag("RpcError", ({ code, message, data }) =>
            Effect.succeed(Response.json({ jsonrpc: "2.0", id, error: { code, message, data } })),
          ),
        ),
      );
    };
    yield* environment(options.variables ?? { RPC_URL: SECRET });
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        vi.stubGlobal("fetch", (url: URL | string, init: { readonly body: BodyInit }) =>
          answer(String(url), init),
        ),
      ),
      () => Effect.sync(() => vi.unstubAllGlobals()),
    );
    return { ofServer, ofBrowser };
  });

/** Drops what this process keeps of the token, as a process that starts has nothing. */
const nothingKept = Effect.andThen(
  Effect.flatMap(Call.cacheOf(Erc20.symbol), Cache.invalidateAll),
  Effect.flatMap(Call.cacheOf(Erc20.decimals), Cache.invalidateAll),
).pipe(
  Effect.provide(Transport.layer(mainnet.pipe(Transport.http()))),
  Effect.provide(FetchHttpClient.layer),
  Effect.orDie,
);

/** Loads files of the page, as a process does that starts. */
const started = <Exports,>(names: ReadonlyArray<string>) =>
  Effect.andThen(
    nothingKept,
    programs<Exports>(
      "guides/ssr",
      [
        ...names,
        "read.ts",
        "follow.ts",
        "Balance.tsx",
        "guides/wallet-selection/ethect.tsx",
        "guides/wallet-selection/app.ts",
      ],
      CHAINS,
    ),
  );

/** The server of the page: `render` with these cookies, and what it wrote. */
const server = Effect.map(
  started<{ readonly render: (request: Request) => Promise<string> }>(["load.ts", "render.tsx"]),
  ({ render }) =>
    (cookies?: string) =>
      Effect.promise(async () => {
        const headers = new Headers(cookies === undefined ? {} : { cookie: cookies });
        const page = await render(new Request("https://example.com/", { headers }));
        const [, html] = /^<div id="root">(.*)<\/div>$/m.exec(page)!;
        const [, data] = /<script id="props" type="application\/json">(.*?)<\/script>/.exec(page)!;
        return { page, html: html!, props: JSON.parse(data!) as Props };
      }),
);

/** The page opens in a browser whose wallet holds this account, and React takes the HTML over. */
const opened = Effect.fnUntraced(function* (
  { html, props }: { readonly html: string; readonly props: Props },
  options: { readonly cookie?: string; readonly holds?: Address.Address } = {},
) {
  const wallet = yield* TestWallet.make({
    accounts: [options.holds ?? alice],
    permitted: true,
  }).pipe(Effect.provideService(Transport.Transport, FakeNode.make({ chainId: 1 }).transport));
  const page = yield* browser({
    html,
    wallets: [{ ...wallet, wallet: { ...wallet.wallet, id: "io.test" } }],
    ...(options.cookie && { cookie: options.cookie }),
  });
  const { Balance, runtime } = yield* started<{
    readonly Balance: ComponentType<Props>;
    readonly runtime: { readonly disposeEffect: Effect.Effect<void> };
  }>([]);
  yield* Effect.addFinalizer(() => runtime.disposeEffect);
  const paragraph = page.document.querySelector("#root p");
  const reported = yield* page.render(<Balance {...props} />, "hydrate");
  return { ...page, reported, paragraph };
});

it.effect(
  "reference/call/dehydrate renders a token symbol as text on both sides at one block",
  () =>
    Effect.gen(function* () {
      type Page = {
        readonly html: string;
        readonly cache: Call.Dehydrated;
        readonly blockHash: Hash.Hash;
      };
      type Read<A> = Effect.Effect<A, unknown, Transport.Transport | Call.Reader>;
      const { pinned, resume } = yield* programs<{
        readonly pinned: (me: Address.Address, blockHash: Hash.Hash) => Read<Page>;
        readonly resume: (page: Page, me: Address.Address) => Read<string>;
      }>("reference/call/dehydrate", ["contracts.ts", "card.ts", "pinned.ts"]);
      const server = machine({ contract: holds("<i>A&B</i>") });
      const client = machine();
      const page = yield* server.run(pinned(alice, server.node.chain.at(3).hash));
      assert.include(page.html, "&lt;i&gt;A&amp;B&lt;/i&gt;");
      const html = yield* client.run(resume({ ...page, cache: wire(page.cache) }, alice));
      assert.strictEqual(html, page.html);
      assert.strictEqual(ran(client.node), 0);
    }),
);

describe("guides/ssr", () => {
  it.live("the balance is in the first HTML, and the browser asks for it alone", () =>
    Effect.gen(function* () {
      const { ofServer, ofBrowser } = yield* nodes();
      const written = yield* (yield* server)(cookieOf(alice));
      assert.strictEqual(written.html, `<p>${Address.checksum(alice)}<!-- -->: <!-- -->1 USDC</p>`);
      assert.strictEqual(ran(ofServer), 3);
      assert.lengthOf(Object.keys(written.props.sent!.cache), 2);
      // the runtime of `ethect.tsx` is loaded there, and nothing ran on it
      assert.lengthOf(ofBrowser.requests, 0);

      const page = yield* opened(written, { cookie: cookieOf(alice) });
      assert.strictEqual(page.text(), ALICE);
      yield* eventually(() => ran(ofBrowser) > 0);
      assert.strictEqual(ran(ofBrowser), 1);
      ofBrowser.chain.mine();
      yield* eventually(() => ran(ofBrowser) > 1);
      assert.strictEqual(ran(ofBrowser), 2);
      assert.strictEqual(page.text(), ALICE);
      // hydrated, and not rendered anew: the element is the one that the server sent
      assert.strictEqual(page.document.querySelector("#root p"), page.paragraph);
      assert.deepStrictEqual(page.reported, []);
      assert.strictEqual(ran(ofServer), 3);
    }),
  );

  it.live("with no cache sent, the browser asks for the three", () =>
    Effect.gen(function* () {
      const { ofBrowser } = yield* nodes();
      const { html, props } = yield* (yield* server)(cookieOf(alice));
      const without = { ...props, sent: { ...props.sent!, cache: {} } };
      yield* opened({ html, props: without }, { cookie: cookieOf(alice) });
      yield* eventually(() => ran(ofBrowser) > 0);
      assert.strictEqual(ran(ofBrowser), 3);
    }),
  );

  it.live("each visitor gets their own account, and nothing of another's", () =>
    Effect.gen(function* () {
      yield* nodes();
      const render = yield* server;
      yield* Effect.forEach(
        Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? alice : bob)),
        (account) =>
          Effect.gen(function* () {
            const { page, props } = yield* render(cookieOf(account));
            const other = account === alice ? bob : alice;
            assert.strictEqual(props.sent!.shown, account === alice ? "1 USDC" : "2 USDC");
            assert.notInclude(page.toLowerCase(), other.slice(2).toLowerCase());
            assert.notInclude(page, "a-key-nobody-may-see");
          }),
        { concurrency: "unbounded", discard: true },
      );
    }),
  );

  it.live("a first visit, or a cookie of no shape: no read, and no account", () =>
    Effect.gen(function* () {
      const { ofServer } = yield* nodes();
      const render = yield* server;
      const cookies = [
        undefined,
        "",
        "connection=%7B%22v%22%3A1%2C",
        "connection=%7B%22v%22%3A1%7D",
      ];
      for (const cookie of cookies)
        assert.strictEqual((yield* render(cookie)).html, "<p>Not connected</p>");
      assert.lengthOf(ofServer.requests, 0);
    }),
  );

  it.live("the user changed account since: what was sent is dropped, and the new one is read", () =>
    Effect.gen(function* () {
      yield* nodes();
      const written = yield* (yield* server)(cookieOf(alice));
      const page = yield* opened(written, { cookie: cookieOf(alice), holds: bob });
      yield* page.shows(BOB);
      assert.notInclude(page.text(), "1 USDC");
      assert.deepStrictEqual(page.reported, []);
    }),
  );

  it.live("a server whose node is silent sends the page, and the browser reads", () =>
    Effect.gen(function* () {
      yield* nodes({ silent: true });
      const written = yield* (yield* server)(cookieOf(alice));
      assert.isUndefined(written.props.sent);
      assert.include(written.html, "reading…");
      const page = yield* opened(written, { cookie: cookieOf(alice) });
      yield* page.shows(ALICE);
      assert.deepStrictEqual(page.reported, []);
    }),
  );

  it.live("a symbol that closes a tag stays a symbol", () =>
    Effect.gen(function* () {
      const symbol = "</script><script>window.taken = true</script>";
      yield* nodes({ symbol });
      const written = yield* (yield* server)(cookieOf(alice));
      // the two scripts of the page, and no other
      assert.lengthOf(written.page.match(/<script/g)!, 2);
      assert.strictEqual(written.props.sent!.shown, `1 ${symbol}`);
    }),
  );

  it.live("a server with no RPC_URL says so", () =>
    Effect.gen(function* () {
      yield* nodes({ variables: {} });
      const { load } = yield* started<{ readonly load: (cookies: string) => Promise<Props> }>([
        "load.ts",
      ]);
      const why = yield* Effect.promise(() => load(cookieOf(alice)).then(() => "", String));
      assert.include(why, "RPC_URL is not set");
    }),
  );
});
