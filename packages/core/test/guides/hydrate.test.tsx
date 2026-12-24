import { assert, describe, it } from "@effect/vitest";
import {
  BigDecimal,
  Config,
  ConfigProvider,
  Effect,
  Fiber,
  Layer,
  ManagedRuntime,
  Option,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { HttpClient } from "effect/http";
import { Window } from "happy-dom";
import { useEffect, useState } from "react";
import { renderToString } from "react-dom/server";
import { encodeAbiParameters, toFunctionSelector } from "viem";
import { mainnet } from "../../src/chains.ts";
import { Address, Block, Call, Transport } from "../../src/index.ts";
import { me, MORPHO, ran, token, Token, USDC } from "../call/cache/machines.ts";
import * as FakeNode from "../call/fakeNode.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { eventually } from "./ethect.ts";

// The React files of `guides/hydrate`, as the page has them, rendered by React: the server's HTML
// goes into a page of happy-dom, which `client.tsx` takes over. Two things differ. Each side has a
// fake node behind its HTTP client, and memories of its own, as two processes have. And what a
// file does as it loads is a function here, so that a test loads it again.

// --- `page.ts` ---------------------------------------------------------------------------------

/** What the page shows, as data. */
const Shown = Schema.Struct({
  symbol: Schema.String,
  balance: Schema.BigDecimal,
  approved: Schema.BigDecimal,
});
type Shown = typeof Shown.Type;

/** What the server sends beside the HTML, and nothing else. */
const Page = Schema.fromJsonString(
  Schema.toCodecJson(
    Schema.Struct({
      shown: Shown,
      cache: Schema.Record(
        Schema.String,
        Schema.Struct({ answer: Schema.String, until: Schema.optionalKey(Schema.Number) }),
      ),
    }),
  ),
);

const accountOf = (url: string) => Address.make(new URL(url).searchParams.get("of") ?? "");

const read = (account: Address.Address) =>
  Effect.gen(function* () {
    const [symbol, decimals, approved, balance] = yield* Call.all([
      Token(USDC).symbol(),
      Token(USDC).decimals(),
      Token(USDC).allowance(account, MORPHO),
      Token(USDC).balanceOf(account),
    ]);
    const amount = (units: bigint) => BigDecimal.make(units, decimals);
    return { symbol, balance: amount(balance), approved: amount(approved) };
  });

// --- `App.tsx` ---------------------------------------------------------------------------------

const App = ({ shown }: { readonly shown: Shown | undefined }) =>
  shown === undefined ? (
    <p>Reading…</p>
  ) : (
    <p>
      {BigDecimal.format(shown.balance)} {shown.symbol}, {BigDecimal.format(shown.approved)}{" "}
      approved
    </p>
  );

// --- `server.tsx` ------------------------------------------------------------------------------

const Node = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("MAINNET_RPC_URL");
    return Transport.layer(mainnet.pipe(Transport.http(url)));
  }),
);

const page = (url: string) =>
  Effect.gen(function* () {
    const [cache, shown] = yield* read(yield* accountOf(url)).pipe(Call.recorded);
    const sent = yield* Schema.encodeEffect(Page)({ shown, cache });
    return [
      `<div id="root">${renderToString(<App shown={shown} />)}</div>`,
      // A symbol is whatever a contract says: `<` is written so that it closes no tag.
      `<script id="page" type="application/json">${sent.replaceAll("<", "\\u003c")}</script>`,
      `<script type="module" src="/client.js"></script>`,
    ].join("\n");
  });

// --- the two machines ----------------------------------------------------------------------------

const SECRET = "https://node.test/v2/a-key-nobody-may-see";
const PUBLIC = "https://public.test";

/** A node of mainnet behind an HTTP client, and what its side of the wire runs with. */
const machine = (contract = token) => {
  const node = FakeNode.make({ chainId: 1, contract });
  const http = MockHttp.make((body) =>
    node.transport.request(body.method, body.params).pipe(
      Effect.map((value) => MockHttp.json(MockHttp.result(body, value))),
      Effect.catchTag("RpcError", ({ code, message, data }) =>
        Effect.succeed(MockHttp.json(MockHttp.error(body, code, message, data))),
      ),
    ),
  );
  const over = <E,>(
    transport: Layer.Layer<Transport.Transport | Call.Reader, E, HttpClient.HttpClient>,
  ) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        ManagedRuntime.make(
          Layer.merge(transport, Call.caching({})).pipe(
            Layer.provide(http.layer),
            Layer.provide(
              ConfigProvider.layer(ConfigProvider.fromUnknown({ MAINNET_RPC_URL: SECRET })),
            ),
          ),
        ),
      ),
      (runtime) => runtime.disposeEffect,
    );
  return { node, over };
};

/** `load` of `server.tsx`, on a server whose contracts answer as `contract` says. */
const served = Effect.fnUntraced(function* (contract = token) {
  const { node, over } = machine(contract);
  const server = yield* over(Node);
  const html = yield* Effect.promise(() =>
    server.runPromise(page(`https://example.com/?of=${me}`)),
  );
  return { node, html };
});

/** The page in a browser, with the HTML a server sent. */
const opened = (html: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const window = new Window({ url: `https://example.com/?of=${me}` });
      const { document, location } = window;
      document.body.innerHTML = html;
      const globals = { window, document, location };
      Object.assign(globalThis, globals);
      return document as unknown as Document;
    }),
    () =>
      Effect.sync(() => {
        for (const name of ["window", "document", "location"])
          Reflect.deleteProperty(globalThis, name);
      }),
  );

// --- `client.tsx` ------------------------------------------------------------------------------

/** What `client.tsx` does as it loads. Gives what React reported, and every text it showed. */
const loaded = Effect.fnUntraced(function* (contract = token) {
  const { node, over } = machine(contract);
  const runtime = yield* over(Transport.layer(mainnet.pipe(Transport.http(PUBLIC))));
  // It reads what the page is as it loads: `window` is there first.
  const { createRoot, hydrateRoot } = yield* Effect.promise(() => import("react-dom/client"));
  const reported: Array<unknown> = [];
  const texts: Array<string> = [];

  function Live({ first }: { readonly first: Shown | undefined }) {
    const [shown, setShown] = useState(first);
    useEffect(() => void texts.push(document.getElementById("root")!.textContent), [shown]);
    useEffect(() => {
      const fiber = runtime.runFork(
        Block.watch.pipe(
          Stream.drop(first === undefined ? 0 : 1),
          Stream.runForEach(() =>
            Effect.flatMap(accountOf(location.href), read).pipe(
              Effect.map(setShown),
              Effect.ignore,
            ),
          ),
          Effect.provideService(Block.Interval, "10 millis"),
        ),
      );
      return () => void runtime.runFork(Fiber.interrupt(fiber));
    }, []);
    return <App shown={shown} />;
  }

  const first = yield* Effect.gen(function* () {
    const sent = document.getElementById("page")?.textContent;
    const { shown, cache } = yield* Schema.decodeUnknownEffect(Page)(sent);
    yield* Call.hydrate(cache);
    return shown;
  }).pipe(Effect.option, Effect.provide(yield* Effect.promise(() => runtime.context())));

  const root = document.getElementById("root")!;
  const onRecoverableError = (error: unknown) => void reported.push(error);
  const mounted = Option.match(first, {
    onSome: (shown) => hydrateRoot(root, <Live first={shown} />, { onRecoverableError }),
    onNone: () => {
      const created = createRoot(root, { onRecoverableError });
      created.render(<Live first={undefined} />);
      return created;
    },
  });
  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      mounted.unmount();
      // React ends its work in the turns that follow, and reads `window` as it does.
      for (let turn = 0; turn < 3; turn++) await new Promise((next) => setImmediate(next));
    }),
  );
  yield* eventually(() => texts.length > 0);
  return { node, reported, texts };
});

describe("guide: send the cache to the browser, with React", () => {
  it.live("the server's HTML is taken over as it is, and nothing is asked twice", () =>
    Effect.gen(function* () {
      const server = yield* served();
      assert.include(server.html, '<div id="root"><p>1.5<!-- --> <!-- -->USDC');
      const document = yield* opened(server.html);
      const paragraph = document.querySelector("#root p");
      const browser = yield* loaded();
      assert.deepStrictEqual(browser.reported, []);
      assert.deepStrictEqual(browser.texts, ["1.5 USDC, 2.5 approved"]);
      // hydrated, and not rendered anew: the element is the one the server sent
      assert.strictEqual(document.querySelector("#root p"), paragraph);
      // the blocks are followed, and no contract was read as the page mounted
      yield* eventually(() => browser.node.count("eth_getBlockByNumber") > 2);
      assert.strictEqual(ran(browser.node), 0);

      // at the next block, the balance alone: the rest is what the server sent
      browser.node.chain.mine();
      yield* eventually(() => ran(browser.node) > 0);
      assert.strictEqual(ran(browser.node), 1);
    }),
  );

  it.live("React says so when the first render is not the server's", () =>
    Effect.gen(function* () {
      const { html } = yield* served();
      yield* opened(html.replace("<p>1.5", "<p>1.4"));
      const { reported } = yield* loaded();
      assert.lengthOf(reported, 1);
      assert.match(String(reported[0]), /Hydration failed/);
    }),
  );

  it.live("data that does not decode: the page reads for itself", () =>
    Effect.gen(function* () {
      const { html } = yield* served();
      for (const broken of [
        html.replace('"cache":', '"cash":'),
        html.replace(/("page" type="application\/json">.{40}).*?</, "$1<"),
        html.replace(/<script id="page".*?<\/script>/, ""),
      ]) {
        assert.notStrictEqual(broken, html);
        yield* Effect.gen(function* () {
          const document = yield* opened(broken);
          const { node, reported, texts } = yield* loaded();
          yield* eventually(() => texts.length > 1);
          assert.deepStrictEqual(texts, ["Reading…", "1.5 USDC, 2.5 approved"]);
          assert.strictEqual(document.querySelector("#root p")!.textContent, texts[1]);
          assert.deepStrictEqual(reported, []);
          assert.strictEqual(ran(node), 4);
        }).pipe(Effect.scoped);
      }
    }),
  );

  it.live("a symbol that closes a tag stays a symbol", () =>
    Effect.gen(function* () {
      const symbol = "</script><script>window.taken = true</script>";
      const contract = (asked: FakeNode.Asked) =>
        asked.data === toFunctionSelector("symbol()")
          ? encodeAbiParameters([{ type: "string" }], [symbol])
          : token(asked);
      const { html } = yield* served(contract);
      // the two scripts of the page, and no other
      assert.lengthOf(html.match(/<script/g)!, 2);
      const document = yield* opened(html);
      assert.lengthOf(document.querySelectorAll("script"), 2);
      const { reported, texts } = yield* loaded(contract);
      assert.deepStrictEqual(texts, [`1.5 ${symbol}, 2.5 approved`]);
      assert.deepStrictEqual(reported, []);
    }),
  );

  it.live(
    "the URL of the server's node is in nothing it sends, nor can a secret be put there",
    () =>
      Effect.gen(function* () {
        const { node, html } = yield* served();
        assert.strictEqual(ran(node), 4);
        assert.notInclude(html, "a-key-nobody-may-see");
        assert.notInclude(html, "node.test");
        // a field that is text does not take a secret: the page is not sent at all
        const url = Redacted.make(SECRET);
        const shown = {
          symbol: url,
          balance: BigDecimal.make(1n, 0),
          approved: BigDecimal.make(1n, 0),
        };
        const refused = yield* Effect.flip(Schema.encodeUnknownEffect(Page)({ shown, cache: {} }));
        assert.notInclude(String(refused), "a-key-nobody-may-see");
        // a field the page does not name is not written
        const wider = { shown: { ...shown, symbol: "USDC", url: SECRET }, cache: {}, url: SECRET };
        assert.notInclude(yield* Schema.encodeEffect(Page)(wider), "a-key-nobody-may-see");
        // and a chain says nothing of the transport it was piped into
        const chain = mainnet.pipe(Transport.http(SECRET));
        const written = JSON.stringify(chain, (_, value: unknown) =>
          typeof value === "bigint" ? `${value}` : value,
        );
        assert.include(written, '"id":1');
        assert.notInclude(written, "a-key-nobody-may-see");
      }),
  );
});
