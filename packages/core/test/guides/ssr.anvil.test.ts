import { NodeServices } from "@effect/platform-node";
import { assert } from "@effect/vitest";
import { Effect, Exit, Layer, ManagedRuntime, Option, Redacted, Stream } from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import { base, mainnet } from "../../src/chains.ts";
import { Ens } from "../../src/ens.ts";
import { Address, Call, Connection, Signer, Transport, Wallets } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode, TestSigner, TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { announcing } from "../wallets/app.ts";
import { asked, type Ethect, ethect, eventually, last, reasonOf } from "./ethect.ts";

// The guide `guides/ssr`, run without React and without a browser: what its `ethect.tsx` adds
// to the file of the picker, its `page.tsx` and its `server.ts`, as the page has them. The
// wallet is a `TestWallet` over the anvil of the harness, and `document` is a cookie jar.
//
// A test runs in Node, where there is no `window`: `Wallets.browser` is here what it is on a
// server.

const ANVIL = 31337;

/** `document`, as far as the page uses it: `cookie`, which reads every cookie and writes one. */
const browser = () => {
  const jar = new Map<string, string>();
  return {
    get cookie() {
      return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    },
    set cookie(written: string) {
      const pair = written.split(";")[0]!;
      jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
    },
  };
};
type Document = ReturnType<typeof browser>;

/** What the `connection` cookie holds: its value, decoded. */
const cookieOf = (document: Document) =>
  decodeURIComponent(/(?:^|; )connection=([^;]*)/.exec(document.cookie)![1]!);

// --- `ethect.tsx`: its three additions, for a `document` or for none ---------------------------

const additions = (document: Document | undefined) => {
  // 1. The cookies of the page. A server has no `document`: it reads nothing.
  const cookies = document === undefined ? undefined : document.cookie;

  // 2. Whatever changes (account, chain, wallet, disconnection), the cookie follows.
  const persist = Connection.changes.pipe(
    Stream.runForEach((state) =>
      Effect.sync(() => {
        document!.cookie = Connection.toCookie(state);
      }),
    ),
  );

  return { cookies, persist };
};

/**
 * The page, loaded: the runtime starts from the cookie and, in a browser, keeps it in step
 * and asks the remembered wallet once. `wallets` is `Wallets.browser` on the page.
 */
const loaded = (
  document: Document | undefined,
  wallets: Layer.Layer<Wallets.Wallets>,
  reconnectTimeout?: "100 millis",
) =>
  Effect.gen(function* () {
    const { cookies, persist } = additions(document);
    const app = yield* ethect(wallets, {
      initial: Connection.fromCookie(cookies),
      ...(reconnectTimeout && { reconnectTimeout }),
    });
    // 3. In the browser, once: the remembered wallet is asked for its accounts. No prompt.
    if (document !== undefined) {
      app.fork(persist);
      app.fork(Connection.reconnect);
    }
    return app;
  });

// --- `page.tsx` ----------------------------------------------------------------------------

/** What `Account` shows for a state: the text of its paragraph. */
const shown = (connection: Connection.State) => {
  switch (connection.status) {
    case "connected": // the wallet says so
      return connection.accounts[0];
    case "reconnecting": // the cookie says so, and the wallet has not answered yet
      return connection.accounts[0] ?? "…";
    default:
      return "Not connected";
  }
};

/**
 * `Page`, on the server: what `Account` renders with first, there and in the browser.
 * `cookies` is the `Cookie` header of the request, or `null` when it has none.
 */
const initialOf = (cookies: string | null) => Connection.fromCookie(cookies);

/** The request a browser sends with the cookies it holds. */
const requestOf = (cookies: string | undefined) =>
  new Request(
    "http://example.test/",
    cookies === undefined ? {} : { headers: { cookie: cookies } },
  );

/** `Account`, mounted in a browser: every render of it, as text. */
const account = (app: Ethect, initial: Connection.State) => {
  const connection = app.useConnection(initial);
  return { connection, texts: () => connection.renders.map(shown) };
};

// --- `server.ts` -----------------------------------------------------------------------------

/** Every request of a server, by the node it goes to. */
type Sent = Array<{ readonly url: string; readonly method: string }>;

/** The nodes of a server, with what is sent to them. The page has URLs, one of them a secret. */
const nodes = (urls: { readonly mainnet: string; readonly base: string }, sent: Sent) => {
  // The names of a visitor can lead to a server they chose: no redirect is followed.
  const Client = FetchHttpClient.layer.pipe(
    Layer.provide(Layer.succeed(FetchHttpClient.RequestInit)({ redirect: "error" })),
  );
  const Http = Layer.effect(HttpClient.HttpClient)(
    Effect.map(HttpClient.HttpClient, (client) =>
      HttpClient.mapRequest(client, (request) => {
        const { body } = request;
        if (body._tag === "Uint8Array") {
          for (const { method } of [JSON.parse(new TextDecoder().decode(body.body))].flat()) {
            sent.push({ url: request.url, method });
          }
        }
        return request;
      }),
    ),
  ).pipe(Layer.provide(Client));

  // What lives as long as the server: its nodes, the names, and what their reads keep.
  return Ens.layer().pipe(
    Layer.provide(Transport.fromChains(mainnet)),
    Layer.provideMerge(
      Transport.chains([
        mainnet.pipe(Transport.http(Redacted.make(urls.mainnet))),
        base.pipe(Transport.http(urls.base)),
      ]),
    ),
    Layer.provide(Http),
  );
};

// What lives as long as a request: its visitor. The cookie is the state, and there is no wallet.
const Visitor = (cookies: string | null) =>
  Connection.layer({ initial: Connection.fromCookie(cookies) }).pipe(
    Layer.provideMerge(Wallets.of([])),
  );

// The account of the cookie, its name and what it holds, or nothing.
const header = Effect.gen(function* () {
  const state = yield* Connection.get;
  const account = state.status === "reconnecting" ? state.accounts[0] : undefined;
  if (account === undefined) return undefined;
  const [name, onMainnet, onBase] = yield* Effect.all(
    [
      Ens.name(account).pipe(Effect.orElseSucceed(() => Option.none<string>())),
      Call.balance(account).pipe(Transport.on(mainnet)),
      Call.balance(account).pipe(Transport.on(base)),
    ],
    { concurrency: "unbounded" },
  );
  return { account, name: Option.getOrUndefined(name), onMainnet, onBase };
});

/** `load`, on a server that started: its runtime is made once, and stops with the test. */
const server = Effect.fnUntraced(function* (urls: Parameters<typeof nodes>[0], sent: Sent = []) {
  const runtime = ManagedRuntime.make(nodes(urls, sent));
  yield* Effect.addFinalizer(() => runtime.disposeEffect);
  return (request: Request) =>
    runtime.runPromise(
      header.pipe(
        Effect.provide(Visitor(request.headers.get("cookie"))),
        Effect.orElseSucceed(() => undefined), // a node did not answer: render without it
      ),
    );
});

const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** A first visit: the user picks the wallet, and the cookie has the connection. */
const visited = Effect.gen(function* () {
  const { alice, bob } = yield* users;
  const wallet = yield* TestWallet.make({ accounts: [alice] });
  const document = browser();
  const app = yield* loaded(document, Wallets.of([wallet.wallet]));
  yield* app.click(Connection.connect(wallet.wallet));
  yield* eventually(() => document.cookie.includes("accounts"));
  // The visit ends: the page is gone, and the cookie stays.
  yield* Effect.promise(() => app.runtime.dispose());
  return { alice, bob, wallet, document };
});

anvil("guide: render on the server", (it) => {
  it.effect("a first visit: whatever the state becomes, the cookie follows", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const document = browser();
      document.cookie = "theme=dark; path=/";
      const app = yield* loaded(document, Wallets.of([wallet.wallet]));
      // the accounts are stored in EIP-55, as every address is written
      const [a, b] = [alice, bob].map(Address.checksum);
      const connected = `{"v":1,"wallet":"test.wallet","accounts":["${a}"],"chainId":${ANVIL}}`;

      // Nothing was stored: the visit starts disconnected, and the cookie says so.
      yield* eventually(() => document.cookie.includes("connection="));
      assert.strictEqual(cookieOf(document), '{"v":1}');
      assert.deepStrictEqual(yield* asked(wallet), []);

      yield* app.click(Connection.connect(wallet.wallet));
      yield* eventually(() => cookieOf(document) !== '{"v":1}');
      assert.strictEqual(cookieOf(document), connected);
      // The value is encoded for a cookie, and the other cookies are left alone.
      assert.notInclude(document.cookie, '"');
      assert.include(document.cookie, "theme=dark");

      yield* wallet.setAccounts([bob, alice]);
      yield* eventually(() => cookieOf(document).includes(`["${b}","${a}"]`));
      yield* wallet.setChain(1);
      yield* eventually(() => cookieOf(document).includes('"chainId":1}'));

      // A disconnection is stored too: the next visit does not connect behind the user's back.
      yield* app.click(Connection.disconnect);
      yield* eventually(() => cookieOf(document) === '{"v":1}');
      assert.deepStrictEqual(Connection.fromCookie(document.cookie), { status: "disconnected" });
    }),
  );

  it.effect("the server: the address of the cookie, a read, and nothing that signs", () =>
    Effect.gen(function* () {
      const { alice, wallet, document } = yield* visited;
      const before = yield* asked(wallet);

      // `Page`: the first render comes from the cookie alone.
      const initial = initialOf(document.cookie);
      assert.deepStrictEqual(initial, {
        status: "reconnecting",
        wallet: "test.wallet",
        accounts: [alice],
        chainId: ANVIL,
      });
      assert.strictEqual(shown(initial), alice);

      // The file of the page, loaded where there is no `document` and no `window`.
      const app = yield* loaded(undefined, Wallets.browser);
      assert.deepStrictEqual(yield* app.click(Wallets.get), Exit.succeed([]));
      // Reads go to the node. Nothing signs, and it says so at once.
      const balance = yield* app.click(Call.balance(alice));
      assert.isTrue(Exit.isSuccess(balance) && balance.value > 0n);
      const signed = yield* app.click(reasonOf(Signer.signMessage("Sign in to Example")));
      assert.deepStrictEqual(signed, Exit.succeed("Disconnected"));
      // No wallet was asked anything for any of it.
      assert.deepStrictEqual(yield* asked(wallet), before);
    }),
  );

  it.effect("the runtime of the page is made when something first runs on it", () =>
    Effect.gen(function* () {
      let built = false;
      const App = Connection.layer().pipe(
        Layer.provideMerge(Wallets.browser),
        Layer.provideMerge(Layer.effectDiscard(Effect.sync(() => void (built = true)))),
      );
      const runtime = ManagedRuntime.make(App);
      yield* Effect.addFinalizer(() => runtime.disposeEffect);
      yield* Effect.sleep("20 millis");
      assert.isFalse(built);
      const state = yield* Effect.promise(() => runtime.runPromise(Connection.get));
      assert.deepStrictEqual(state, { status: "disconnected" });
      assert.isTrue(built);
    }),
  );

  it.effect("the browser, on load: the same first render, then what the wallet says now", () =>
    Effect.gen(function* () {
      const { alice, bob, wallet, document } = yield* visited;
      const cookie = cookieOf(document);
      // Since the last visit, the user picked another account in the wallet.
      yield* wallet.setAccounts([bob, alice]);
      const before = (yield* asked(wallet)).length;

      const app = yield* loaded(document, Wallets.of([wallet.wallet]));
      const { connection, texts } = account(app, initialOf(document.cookie));
      yield* eventually(() => last(connection.renders).status === "connected");
      // The server's address first, twice: from `initial`, then from the runtime. Then the wallet's.
      assert.deepStrictEqual(texts(), [alice, alice, bob]);
      assert.deepStrictEqual(
        connection.renders.map((state) => state.status),
        ["reconnecting", "reconnecting", "connected"],
      );
      // No prompt: the request that prompts is never sent.
      assert.deepStrictEqual((yield* asked(wallet)).slice(before), ["eth_accounts", "eth_chainId"]);
      // The cookie follows what the wallet says now.
      yield* eventually(() => cookieOf(document) !== cookie);
      assert.include(
        cookieOf(document),
        `["${Address.checksum(bob)}","${Address.checksum(alice)}"]`,
      );
      // And what signs goes to that wallet again.
      const signed = yield* app.click(Signer.signMessage("Sign in to Example"));
      assert.isTrue(Exit.isSuccess(signed));
    }),
  );

  it.effect(
    "with no server: the picker starts disconnected, and a reload keeps the connection",
    () =>
      Effect.gen(function* () {
        const { alice, wallet, document } = yield* visited;
        const before = (yield* asked(wallet)).length;
        // A reload of a page that only the browser renders: the same file, and no `initial`
        // from a server. The picker of `guides/wallet-selection` starts as it always does.
        const app = yield* loaded(document, Wallets.of([wallet.wallet]));
        const connection = app.useConnection({ status: "disconnected" });
        yield* eventually(() => last(connection.renders).status === "connected");
        assert.deepStrictEqual(
          connection.renders.map((state) => state.status),
          ["disconnected", "reconnecting", "connected"],
        );
        assert.deepStrictEqual(last(connection.renders), {
          status: "connected",
          wallet: "test.wallet",
          accounts: [alice],
          chainId: ANVIL,
        });
        // The cookie and `Connection.reconnect` did it: the wallet was asked, without a prompt.
        assert.deepStrictEqual((yield* asked(wallet)).slice(before), [
          "eth_accounts",
          "eth_chainId",
        ]);
      }),
  );

  it.effect("a wallet that announces itself after the page loaded is waited for", () =>
    Effect.gen(function* () {
      const { alice, wallet, document } = yield* visited;
      const cookie = document.cookie;
      // A browser whose wallets have not announced themselves yet.
      const source = yield* announcing;
      const app = yield* loaded(document, source.layer);
      const { connection, texts } = account(app, initialOf(document.cookie));
      yield* Effect.sleep("100 millis");
      // Still what the cookie said, and the cookie was written again as it was.
      assert.deepStrictEqual(texts(), [alice, alice]);
      assert.strictEqual(last(connection.renders).status, "reconnecting");
      assert.strictEqual(document.cookie, cookie);

      yield* source.announce(wallet.wallet);
      yield* eventually(() => last(connection.renders).status === "connected");
      assert.deepStrictEqual(texts(), [alice, alice, alice]);
    }),
  );

  it.effect("a wallet that never shows up is given up: disconnected, and the cookie says so", () =>
    Effect.gen(function* () {
      const { alice, document } = yield* visited;
      const source = yield* announcing;
      const app = yield* loaded(document, source.layer, "100 millis");
      const { connection, texts } = account(app, initialOf(document.cookie));
      yield* eventually(() => last(connection.renders).status === "disconnected");
      assert.deepStrictEqual(texts(), [alice, alice, "Not connected"]);
      yield* eventually(() => cookieOf(document) === '{"v":1}');
    }),
  );

  it.effect("the user removed the site from the wallet: disconnected, and no prompt", () =>
    Effect.gen(function* () {
      const { wallet, document } = yield* visited;
      yield* wallet.setAccounts([]);
      const before = (yield* asked(wallet)).length;
      const app = yield* loaded(document, Wallets.of([wallet.wallet]));
      const connection = app.useConnection(initialOf(document.cookie));
      yield* eventually(() => last(connection.renders).status === "disconnected");
      assert.notInclude((yield* asked(wallet)).slice(before), "eth_requestAccounts");
      yield* eventually(() => cookieOf(document) === '{"v":1}');
    }),
  );

  it.effect("a cookie anyone wrote: rendered with, never believed", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      // The cookie names an account the wallet of this visitor does not hold.
      const forged = `{"v":1,"wallet":"test.wallet","accounts":["${bob}"],"chainId":1}`;
      const document = browser();
      document.cookie = `connection=${encodeURIComponent(forged)}; path=/`;

      // The server renders with it, and can do nothing in its name.
      const initial = initialOf(document.cookie);
      assert.strictEqual(initial.status, "reconnecting");
      assert.strictEqual(shown(initial), bob);
      const onServer = yield* loaded(undefined, Wallets.browser);
      const none = yield* onServer.click(reasonOf(Signer.signMessage("I am the owner")));
      assert.deepStrictEqual(none, Exit.succeed("Disconnected"));

      // In the browser the wallet says who is there, and the cookie is put right.
      const app = yield* loaded(document, Wallets.of([wallet.wallet]));
      const { connection, texts } = account(app, initial);
      yield* eventually(() => last(connection.renders).status === "connected");
      assert.deepStrictEqual(texts(), [bob, bob, alice]);
      yield* eventually(() => cookieOf(document).includes(Address.checksum(alice)));
      assert.notInclude(cookieOf(document).toLowerCase(), bob);
    }),
  );

  it.effect("the cookie: ours among others, and what is not ours reads as disconnected", () =>
    Effect.sync(() => {
      const stored: Connection.State = {
        status: "reconnecting",
        wallet: "io.metamask",
        accounts: [],
        chainId: 1,
      };
      const encoded = encodeURIComponent(
        '{"v":1,"wallet":"io.metamask","accounts":[],"chainId":1}',
      );
      assert.deepStrictEqual(Connection.fromCookie(`connection=${encoded}`), stored);
      assert.deepStrictEqual(
        Connection.fromCookie(`theme=dark; connection=${encoded}; lang=en`),
        stored,
      );
      for (const cookies of [
        // another cookie whose name ends the same way is not ours
        `myconnection=${encoded}`,
        // no cookie, on a server or on a first visit
        undefined,
        null,
        "",
        "theme=dark",
        // a value that does not decode, and one that is cut
        "connection=%E0%A4%A",
        "connection=%7B",
      ]) {
        assert.deepStrictEqual(Connection.fromCookie(cookies), { status: "disconnected" });
      }
      // What the page writes is the whole cookie, kept for a year, and it reads it back.
      const written = Connection.toCookie(stored);
      assert.strictEqual(written, `connection=${encoded}; Path=/; Max-Age=31536000; SameSite=Lax`);
      assert.deepStrictEqual(Connection.fromCookie(written), stored);
    }),
  );

  it.effect("server.ts: nodes for the life of the server, and a visitor for each request", () =>
    Effect.gen(function* () {
      const [alice, bob] = TestSigner.accounts;
      const [one, two] = yield* Effect.all(
        ["1", "8453"].map((id) => AnvilNode.make({ args: ["--chain-id", id] })),
        { concurrency: "unbounded" },
      );
      const urls = { mainnet: one!.httpUrl, base: two!.httpUrl };
      const sent: Sent = [];
      const load = yield* server(urls, sent);
      const cookieFor = (account: Address.Address) =>
        Connection.toCookie({
          status: "reconnecting",
          wallet: "io.metamask",
          accounts: [account],
          chainId: 1,
        });
      const shownTo = (account: Address.Address) => ({
        account,
        name: undefined, // these nodes have no names
        onMainnet: 10n ** 22n,
        onBase: 10n ** 22n,
      });
      const asking = (method: string) => sent.filter((request) => request.method === method);

      // Nothing is read for a visitor who was never here.
      assert.isUndefined(yield* Effect.promise(() => load(requestOf(undefined))));
      assert.deepStrictEqual(sent, asking("eth_chainId"));

      const first = yield* Effect.promise(() => load(requestOf(cookieFor(alice))));
      assert.deepStrictEqual(first, shownTo(alice));
      assert.sameDeepMembers(
        asking("eth_chainId"),
        Object.values(urls).map((url) => ({ url, method: "eth_chainId" })),
      );

      // Visitors at the same time: each has the account of their own cookie.
      const [mine, theirs, nobody] = yield* Effect.promise(() =>
        Promise.all([
          load(requestOf(cookieFor(alice))),
          load(requestOf(cookieFor(bob))),
          load(requestOf(undefined)),
        ]),
      );
      assert.deepStrictEqual([mine, theirs, nobody], [shownTo(alice), shownTo(bob), undefined]);
      // The nodes are those of before: no request asked them again where they are.
      assert.lengthOf(asking("eth_chainId"), 2);

      // A node that does not answer: the page renders without what it shows.
      const down = yield* server({ ...urls, base: "http://127.0.0.1:1" });
      assert.isUndefined(yield* Effect.promise(() => down(requestOf(cookieFor(alice)))));
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
