import { assert, describe, it } from "@effect/vitest";
import {
  BigDecimal,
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
import { FetchHttpClient } from "effect/http";
import { Window } from "happy-dom";
import { StrictMode, useEffect, useState } from "react";
import { renderToString } from "react-dom/server";
import { encodeAbiParameters, toFunctionSelector } from "viem";
import { mainnet } from "../../src/chains.ts";
import { Address, Block, Call, Connection, Transport, Wallets } from "../../src/index.ts";
import { TestSigner } from "../../src/testing.ts";
import { me, MORPHO, ran, token, Token, USDC } from "../call/cache/machines.ts";
import * as FakeNode from "../call/fakeNode.ts";
import * as MockHttp from "../harness/mockHttp.ts";
import { eventually } from "./ethect.ts";

// The cache of a server given to its browser, as `reference/call/dehydrate` has it, rendered by React: the server's HTML
// goes into a page of happy-dom, which `browser.tsx`, or `Card.tsx` of a framework, takes over. Two
// things differ. Each side has a fake node behind its HTTP client, and memories of its own, as two
// processes have. And what a file does as it loads is a function here, so that a test loads it again.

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

// --- `url.ts` ----------------------------------------------------------------------------------

const accountIn = (url: string) =>
  Address.make(new URL(url).searchParams.get("of") ?? "").pipe(
    Effect.option,
    Effect.map(Option.getOrUndefined),
    Effect.runSync,
  );

// --- `render.tsx` ------------------------------------------------------------------------------

const Node = Transport.layer(mainnet.pipe(Transport.httpFromEnv("MAINNET_RPC_URL"))).pipe(
  Layer.provide(FetchHttpClient.layer),
);

const page = (url: string) =>
  Effect.gen(function* () {
    const account = accountIn(url);
    if (account === undefined) return `<p>Whose balance? Add ?of=0x… to the URL.</p>`;
    const [cache, shown] = yield* read(account).pipe(
      Call.recorded,
      Effect.timeout("1 second"),
      // no answer: the browser reads for itself
      Effect.orElseSucceed(() => [{}, undefined] as const),
    );
    const sent = shown ? yield* Schema.encodeEffect(Page)({ shown, cache }) : "";
    return [
      `<div id="root">${renderToString(<App shown={shown} />)}</div>`,
      // A symbol is whatever a contract says: `<` is written so that it closes no tag.
      `<script id="page" type="application/json">${sent.replaceAll("<", "\\u003c")}</script>`,
      `<script type="module" src="/browser.js"></script>`,
    ].join("\n");
  });

// --- the two machines ----------------------------------------------------------------------------

const SECRET = "https://node.test/v2/a-key-nobody-may-see";
const PUBLIC = "https://public.test";

/** A node of mainnet behind an HTTP client, and what its side of the wire runs with. */
const machine = (contract = token, silent = false) => {
  const node = FakeNode.make({ chainId: 1, contract });
  const http = MockHttp.make((body) =>
    silent
      ? Effect.never
      : node.transport.request(body.method, body.params).pipe(
          Effect.map((value) => MockHttp.json(MockHttp.result(body, value))),
          Effect.catchTag("RpcError", ({ code, message, data }) =>
            Effect.succeed(MockHttp.json(MockHttp.error(body, code, message, data))),
          ),
        ),
  );
  const over = <R, E>(layer: Layer.Layer<R, E>) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        ManagedRuntime.make(
          Layer.merge(layer, Call.caching({})).pipe(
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

/** `load` of `render.tsx`, on a server whose contracts answer as `contract` says. */
const served = Effect.fnUntraced(function* (contract = token, query = `?of=${me}`) {
  const { node, over } = machine(contract);
  const server = yield* over(Node);
  const html = yield* Effect.promise(() => server.runPromise(page(`https://example.com/${query}`)));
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

/** Mounts a component, and unmounts it with the scope: React ends its work in the turns that follow. */
const mounted = (mount: () => { readonly unmount: () => void }) =>
  Effect.acquireRelease(Effect.sync(mount), (root) =>
    Effect.promise(async () => {
      root.unmount();
      for (let turn = 0; turn < 3; turn++) await new Promise((next) => setImmediate(next));
    }),
  );

// --- `browser.tsx` -----------------------------------------------------------------------------

/** What `browser.tsx` does as it loads. Gives what React reported, and every text it showed. */
const loaded = Effect.fnUntraced(function* (contract = token) {
  const { node, over } = machine(contract);
  const runtime = yield* over(
    Transport.layer(mainnet.pipe(Transport.http(PUBLIC))).pipe(
      Layer.provide(FetchHttpClient.layer),
    ),
  );
  // It reads what the page is as it loads: `window` is there first.
  const { createRoot, hydrateRoot } = yield* Effect.promise(() => import("react-dom/client"));
  const reported: Array<unknown> = [];
  const texts: Array<string> = [];

  function Live({ first }: { readonly first: Shown | undefined }) {
    const [shown, setShown] = useState(first);
    useEffect(() => void texts.push(document.getElementById("root")!.textContent), [shown]);
    useEffect(() => {
      const account = accountIn(location.href);
      if (account === undefined) return;
      const fiber = runtime.runFork(
        Block.watch.pipe(
          Stream.drop(first === undefined ? 0 : 1),
          Stream.runForEach(() => read(account).pipe(Effect.map(setShown), Effect.ignore)),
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
  yield* mounted(() =>
    Option.match(first, {
      onSome: (shown) => hydrateRoot(root, <Live first={shown} />, { onRecoverableError }),
      onNone: () => {
        const created = createRoot(root, { onRecoverableError });
        created.render(<Live first={undefined} />);
        return created;
      },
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

  it.live("a URL that names no account is a page without a balance", () =>
    Effect.gen(function* () {
      for (const query of ["", "?of=", "?of=vitalik.eth", "?of=0x1234"]) {
        const { node, html } = yield* served(token, query);
        assert.strictEqual(html, "<p>Whose balance? Add ?of=0x… to the URL.</p>");
        assert.lengthOf(node.requests, 0);
      }
    }),
  );

  it.live("a server whose node is silent sends the page, and the browser reads for itself", () =>
    Effect.gen(function* () {
      const { over } = machine(token, true);
      const server = yield* over(Node);
      const html = yield* Effect.promise(() =>
        server.runPromise(page(`https://example.com/?of=${me}`)),
      );
      assert.include(html, '<div id="root"><p>Reading…</p></div>');
      yield* opened(html);
      const { reported, texts } = yield* loaded();
      yield* eventually(() => texts.length > 1);
      assert.deepStrictEqual(texts, ["Reading…", "1.5 USDC, 2.5 approved"]);
      assert.deepStrictEqual(reported, []);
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

// --- `account.ts`, `load.ts` and `Card.tsx`: a framework writes the HTML and carries the data -----

const accountOf = (state: Connection.State) =>
  state._tag === "Connected" || state._tag === "Reconnecting" ? state.accounts[0] : undefined;

const [alice, bob] = TestSigner.accounts;

/** Alice has 1 USDC and approved 10, Bob has 2 and approved 20, whatever the machine. */
const mine = (asked: FakeNode.Asked) => {
  const units = asked.data.toLowerCase().includes(alice.slice(2).toLowerCase()) ? 1n : 2n;
  const answer = (value: bigint) => encodeAbiParameters([{ type: "uint256" }], [value * 10n ** 6n]);
  if (asked.data.startsWith(toFunctionSelector("balanceOf(address)"))) return answer(units);
  if (asked.data.startsWith(toFunctionSelector("allowance(address,address)")))
    return answer(units * 10n);
  return token(asked);
};
const ALICE = "1 USDC, 10 approved";
const BOB = "2 USDC, 20 approved";

/** The `Cookie` header of a visitor who connected this account before. */
const cookieOf = (account: Address.Address) =>
  Connection.toCookie({
    _tag: "Reconnecting",
    wallet: "test.wallet",
    accounts: [account],
    chainId: 1,
  }).split(";")[0]!;

/** A server that started, and its `load`. What a loader returns is JSON before `Card` has it. */
const framework = Effect.fnUntraced(function* (silent = false) {
  const { node, over } = machine(mine, silent);
  const server = yield* over(Node);
  const load = async (cookies: string | null) => {
    const initial = Connection.fromCookie(cookies);
    const account = accountOf(initial);
    if (account === undefined) return { initial };
    const sent = await server.runPromise(
      Effect.gen(function* () {
        const [cache, shown] = yield* read(account).pipe(Call.recorded);
        return yield* Schema.encodeEffect(Page)({ shown, cache });
      }).pipe(
        Effect.timeout("1 second"),
        Effect.orElseSucceed(() => undefined),
      ),
    );
    return { initial, sent };
  };
  return {
    node,
    load: (cookies: string | null) =>
      Effect.promise(async () => JSON.parse(JSON.stringify(await load(cookies))) as CardProps),
  };
});

interface CardProps {
  readonly initial: Connection.State;
  readonly sent?: string | undefined;
}

/** `Card.tsx` and the `ethect.tsx` it imports, loaded by a page whose wallet holds these accounts. */
const card = Effect.fnUntraced(function* (accounts: ReadonlyArray<Address.Address>) {
  const { node, over } = machine(mine);
  const answers: Record<string, unknown> = { eth_accounts: accounts, eth_chainId: "0x1" };
  const provider = {
    request: ({ method }: { readonly method: string }) => Promise.resolve(answers[method]),
    on: () => undefined,
    removeListener: () => undefined,
  };
  const wallet = { id: "test.wallet", name: "Test wallet", provider: Effect.succeed(provider) };
  const cookies = typeof document === "undefined" ? undefined : document.cookie;
  const runtime = yield* over(
    Connection.layer({ initial: Connection.fromCookie(cookies) }).pipe(
      Layer.provideMerge(Wallets.of([wallet])),
      Layer.provideMerge(Transport.layer(mainnet.pipe(Transport.http(PUBLIC)))),
      Layer.provide(FetchHttpClient.layer),
    ),
  );
  const memories = yield* Effect.promise(() => runtime.context());

  function useConnection(initial: Connection.State) {
    const [value, setValue] = useState(initial);
    useEffect(() => {
      const fiber = runtime.runFork(
        Stream.runForEach(Connection.changes, (next) => Effect.sync(() => setValue(next))),
      );
      return () => void runtime.runFork(Fiber.interrupt(fiber));
    }, []);
    return value;
  }

  const open = (sent: string | undefined) =>
    Effect.gen(function* () {
      const { shown, cache } = yield* Schema.decodeUnknownEffect(Page)(sent);
      // In the browser only: a server's memory is shared by its visitors.
      if (typeof document !== "undefined") yield* Call.hydrate(cache);
      return shown;
    }).pipe(
      Effect.option,
      Effect.map(Option.getOrUndefined),
      Effect.provide(memories),
      Effect.runSync,
    );

  function Live({ account, sent }: { account: Address.Address; sent: string | undefined }) {
    const [first] = useState(() => open(sent));
    const [shown, setShown] = useState(first);
    useEffect(() => {
      const fiber = runtime.runFork(
        Block.watch.pipe(
          Stream.drop(first === undefined ? 0 : 1),
          Stream.runForEach(() => read(account).pipe(Effect.map(setShown), Effect.ignore)),
          Effect.provideService(Block.Interval, "10 millis"),
        ),
      );
      return () => void runtime.runFork(Fiber.interrupt(fiber));
    }, [account, first]);
    return <App shown={shown} />;
  }

  function Card({ initial, sent }: CardProps) {
    const account = accountOf(useConnection(initial));
    if (account === undefined) return <p>Not connected</p>;
    const isSent = account === accountOf(initial);
    return <Live key={account} account={account} sent={isSent ? sent : undefined} />;
  }

  /** The browser takes the HTML over. Gives what React reported. */
  const hydrated = Effect.fnUntraced(function* (props: CardProps) {
    const { hydrateRoot } = yield* Effect.promise(() => import("react-dom/client"));
    const reported: Array<unknown> = [];
    const root = document.getElementById("root")!;
    yield* mounted(() =>
      hydrateRoot(
        root,
        <StrictMode>
          <Card {...props} />
        </StrictMode>,
        {
          onRecoverableError: (error) => void reported.push(error),
        },
      ),
    );
    runtime.runFork(Connection.reconnect);
    return reported;
  });

  return {
    node,
    runtime,
    hydrated,
    html: (props: CardProps) => renderToString(<Card {...props} />),
  };
});

describe("guide: send the cache to the browser, in a framework", () => {
  it.live("each visitor gets their own account, and nothing of another's", () =>
    Effect.gen(function* () {
      const { load } = yield* framework();
      const { html } = yield* card([]);
      yield* Effect.forEach(
        Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? alice : bob)),
        (account) =>
          Effect.gen(function* () {
            const props = yield* load(cookieOf(account));
            const other = account === alice ? bob : alice;
            assert.include(html(props), account === alice ? "<p>1<" : "<p>2<");
            assert.notInclude(props.sent!.toLowerCase(), other.slice(2).toLowerCase());
          }),
        { concurrency: "unbounded", discard: true },
      );
    }),
  );

  it.live("nobody connected, or a cookie of no shape: no read, and no account", () =>
    Effect.gen(function* () {
      const { node, load } = yield* framework();
      const { html } = yield* card([]);
      for (const cookies of [
        null,
        "",
        "connection=%7B%22v%22%3A1%2C",
        "connection=%7B%22v%22%3A1%7D",
      ])
        assert.strictEqual(html(yield* load(cookies)), "<p>Not connected</p>");
      assert.lengthOf(node.requests, 0);
    }),
  );

  it.live("the browser takes the HTML over, and the next block asks the balance alone", () =>
    Effect.gen(function* () {
      const { load } = yield* framework();
      const props = yield* load(cookieOf(alice));
      const document = yield* opened("");
      document.cookie = cookieOf(alice);
      const { node, hydrated, html } = yield* card([alice]);
      document.body.innerHTML = `<div id="root">${html(props)}</div>`;
      const paragraph = document.querySelector("#root p")!;
      const reported = yield* hydrated(props);
      yield* eventually(() => node.count("eth_getBlockByNumber") > 2);
      // the element the server sent, and what it said
      assert.strictEqual(document.querySelector("#root p"), paragraph);
      assert.strictEqual(paragraph.textContent, ALICE);
      assert.deepStrictEqual(reported, []);
      assert.strictEqual(ran(node), 0);
      node.chain.mine();
      yield* eventually(() => ran(node) > 0);
      assert.strictEqual(ran(node), 1);
    }),
  );

  it.live("a wallet on another account: what was sent is dropped, and the new one is read", () =>
    Effect.gen(function* () {
      const { load } = yield* framework();
      const props = yield* load(cookieOf(alice));
      const document = yield* opened("");
      document.cookie = cookieOf(alice);
      const { hydrated, html } = yield* card([bob]);
      document.body.innerHTML = `<div id="root">${html(props)}</div>`;
      const reported = yield* hydrated(props);
      const root = document.getElementById("root")!;
      assert.strictEqual(root.textContent, ALICE);
      yield* eventually(() => root.textContent === BOB);
      assert.deepStrictEqual(reported, []);
    }),
  );

  it.live("rendered on a server, `Card` gives nothing to the memory every visitor shares", () =>
    Effect.gen(function* () {
      const { load } = yield* framework();
      const props = yield* load(cookieOf(alice));
      const { node, runtime, html } = yield* card([]);
      assert.include(html(props), "<p>1<");
      yield* Effect.promise(() => runtime.runPromise(read(alice)));
      assert.strictEqual(ran(node), 4);
    }),
  );

  it.live("a silent node costs a second, and the page has no balance", () =>
    Effect.gen(function* () {
      const { load } = yield* framework(true);
      const { html } = yield* card([]);
      const props = yield* load(cookieOf(alice));
      assert.isUndefined(props.sent);
      assert.strictEqual(html(props), "<p>Reading…</p>");
    }),
  );
});
