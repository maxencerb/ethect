import { assert, describe, it, vi } from "@effect/vitest";
import {
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  References,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { CoinbaseWallet, Popup } from "../../src/coinbase.ts";
import { Connection, Eip1193, Signer, type Transport, Wallets } from "../../src/index.ts";
import { Eth, Wallet } from "../../src/rpc.ts";
import * as Http from "../ens/fakeHttp.ts";
import { assertSealed, marker, observed } from "../harness/leaks.ts";
import { alice, wire } from "../signer/wallet/scripted.ts";
import { followed } from "../wallets/app.ts";
import { ask, codeOf, options, page, store, until, wallet } from "./app.ts";

/** A popup a test plays by hand: what the page posts, and what it is told. */
const played = () => {
  const window = {
    opened: [] as Array<URL>,
    posted: [] as Array<any>,
    closed: false,
    tell: (_message: unknown) => {},
  };
  const layer = Layer.succeed(Popup.Popup)({
    available: true,
    open: (url, receive) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          window.opened.push(url);
          window.closed = false;
          window.tell = receive;
          return {
            post: (message) => Effect.sync(() => void window.posted.push(message)),
            focus: Effect.void,
            closed: Effect.sync(() => window.closed),
          };
        }),
        () => Effect.sync(() => void (window.closed = true)),
      ),
  });
  return { window, layer };
};

const over = (
  popup: Layer.Layer<Popup.Popup>,
  http = Http.none,
  more: Partial<CoinbaseWallet.Options> = {},
) =>
  Effect.map(
    Layer.build(
      CoinbaseWallet.onPopup({ ...options, ...more }).pipe(
        Layer.provide([popup, http.layer, KeyValueStore.layerMemory]),
      ),
    ),
    (context) => ask(Context.get(context, CoinbaseWallet.CoinbaseWallet).provider),
  );

/** The page at an address, served with these headers. */
const served = (headers: Record<string, string>) =>
  Effect.gen(function* () {
    yield* Effect.acquireRelease(
      Effect.sync(() => vi.stubGlobal("location", new URL("https://example.com/swap?a=b#c"))),
      () => Effect.sync(() => vi.unstubAllGlobals()),
    );
    return Http.make(() => new Response(null, { headers }));
  });

const refused = (
  asked: Effect.Effect<unknown, { readonly code: unknown; readonly message: string }>,
) => Effect.forkChild(Effect.flip(asked), { startImmediately: true });

describe("CoinbaseWallet: a popup that goes wrong", () => {
  it.effect("never loaded: the request fails after `loadTimeout`, and the window is closed", () =>
    Effect.gen(function* () {
      const { layer, window } = played();
      const request = yield* over(layer, Http.none, { loadTimeout: "10 seconds" });
      const fiber = yield* refused(request("eth_requestAccounts"));
      yield* TestClock.adjust("9 seconds");
      assert.isFalse(window.closed);
      yield* TestClock.adjust("1 seconds");
      const error = yield* Fiber.join(fiber);
      assert.strictEqual(error.code, -32603);
      assert.include(error.message, "did not load");
      assert.isTrue(window.closed);
      assert.deepStrictEqual(window.posted, []);
    }),
  );

  it.effect("an invalid loadTimeout fails the request before a window opens", () =>
    Effect.gen(function* () {
      for (const loadTimeout of ["soon", Symbol(), null, Number.NaN]) {
        const { layer, window } = played();
        const request = yield* over(layer, Http.none, { loadTimeout: loadTimeout as never });
        const fiber = yield* refused(request("eth_requestAccounts"));
        yield* TestClock.adjust("30 seconds");
        assert.isDefined(fiber.pollUnsafe());
        const error = yield* Fiber.join(fiber);
        assert.strictEqual(error.code, -32603);
        assert.include(error.message, "loadTimeout");
        assert.deepStrictEqual(window.opened, []);
      }
    }),
  );

  it.effect("closed before it loaded: 4001", () =>
    Effect.gen(function* () {
      const { layer, window } = played();
      const http = yield* served({});
      const request = yield* over(layer, http);
      const fiber = yield* refused(request("eth_requestAccounts"));
      window.closed = true;
      yield* TestClock.adjust("1 seconds");
      assert.strictEqual((yield* Fiber.join(fiber)).code, 4001);
      // the page's own headers, and nothing of its query
      assert.deepStrictEqual(
        http.requests.map(({ method, url }) => [method, url]),
        [["HEAD", "https://example.com/swap"]],
      );
      assert.notProperty(http.requests[0]!.headers, "traceparent");
    }),
  );

  for (const policy of ["same-origin", `same-origin; report-to="coop"`, "noopener-allow-popups"]) {
    it.effect(`gone before it loaded, under ${policy}: the header may be why, and has a cure`, () =>
      Effect.gen(function* () {
        const { layer, window } = played();
        const http = yield* served({ "cross-origin-opener-policy": policy });
        const request = yield* over(layer, http);
        const fiber = yield* refused(request("eth_requestAccounts"));
        window.closed = true;
        yield* TestClock.adjust("1 seconds");
        const error = yield* Fiber.join(fiber);
        assert.strictEqual(error.code, -32603);
        assert.include(error.message, "It was closed, or");
        assert.include(error.message, `Cross-Origin-Opener-Policy: ${policy.split(";")[0]}"`);
        assert.include(error.message, `serve it with "same-origin-allow-popups"`);
      }),
    );
  }

  it.effect("closed once it is loaded: 4001, and no header is asked for", () =>
    Effect.gen(function* () {
      const { layer, window } = played();
      const request = yield* over(layer);
      const fiber = yield* refused(request("eth_requestAccounts"));
      window.tell({ event: "PopupLoaded", id: "hello" });
      window.closed = true;
      yield* TestClock.adjust("1 seconds");
      assert.strictEqual((yield* Fiber.join(fiber)).code, 4001);
    }),
  );

  it.live("closed without a word: the next request does not go to it", () =>
    Effect.gen(function* () {
      const { layer, window } = played();
      const request = yield* over(layer);
      const first = yield* refused(request("eth_requestAccounts"));
      window.tell({ event: "PopupLoaded", id: "hello" });
      window.closed = true;
      // before the page looked again whether it is there
      const second = yield* refused(request("wallet_connect", [{ version: "1" }]));
      assert.strictEqual(window.opened.length, 2);
      assert.strictEqual((yield* Fiber.join(first)).code, 4001);
      window.tell({ event: "PopupUnload" });
      assert.strictEqual((yield* Fiber.join(second)).code, 4001);
    }),
  );

  it.effect("a page without https is refused first, and nothing opens", () =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        // what a browser gives a page over http: no `subtle`, and no `randomUUID`
        Effect.sync(() => vi.stubGlobal("crypto", {})),
        () => Effect.sync(() => vi.unstubAllGlobals()),
      );
      const { layer, window } = played();
      const request = yield* over(layer);
      const error = yield* Effect.flip(request("eth_requestAccounts"));
      assert.strictEqual(error.code, -32603);
      assert.include(error.message, "served over https");
      assert.deepStrictEqual(window.opened, []);
    }),
  );

  it.effect("a window that fails as it opens leaves nothing behind", () =>
    Effect.gen(function* () {
      let left = 0;
      const broken = Layer.succeed(Popup.Popup)({
        available: true,
        open: () =>
          Effect.andThen(
            Effect.addFinalizer(() => Effect.sync(() => void left++)),
            Effect.die(new Error("a window of the app's own")),
          ),
      });
      const context = yield* Layer.build(
        CoinbaseWallet.onPopup(options).pipe(
          Layer.provide([broken, Http.none.layer, KeyValueStore.layerMemory]),
        ),
      );
      const { provider } = Context.get(context, CoinbaseWallet.CoinbaseWallet);
      for (const count of [1, 2]) {
        // `ask` takes an error with a code, and throws for any other
        const error = yield* Effect.flip(ask(provider)("eth_requestAccounts"));
        assert.strictEqual(error.code, -32603);
        assert.include(error.message, "The wallet failed at eth_requestAccounts");
        // what it says may be anything, and is left out
        assert.notInclude(error.message, "a window of the app's own");
        assert.strictEqual(left, count);
      }
    }),
  );

  it.effect("a browser with no `randomUUID` is refused first, and nothing opens", () =>
    Effect.gen(function* () {
      const { subtle } = crypto;
      const getRandomValues = crypto.getRandomValues.bind(crypto);
      yield* Effect.acquireRelease(
        Effect.sync(() => vi.stubGlobal("crypto", { subtle, getRandomValues })),
        () => Effect.sync(() => vi.unstubAllGlobals()),
      );
      const { layer, window } = played();
      const request = yield* over(layer);
      const error = yield* Effect.flip(request("eth_requestAccounts"));
      assert.strictEqual(error.code, -32603);
      assert.include(error.message, "gives no cryptography");
      assert.deepStrictEqual(window.opened, []);
    }),
  );

  it.effect("a wallet that is not on https is refused before anything opens, or is local", () =>
    Effect.gen(function* () {
      for (const url of ["http://keys.example.com/connect", "http://localhost.example.com"]) {
        const { layer, window } = played();
        const request = yield* over(layer, Http.none, { url });
        const error = yield* Effect.flip(request("eth_requestAccounts"));
        assert.strictEqual(error.code, -32603);
        assert.include(error.message, "is not on https");
        assert.deepStrictEqual(window.opened, []);
      }
      for (const url of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"]) {
        const { layer, window } = played();
        const request = yield* over(layer, Http.none, { url });
        yield* refused(request("eth_requestAccounts"));
        assert.strictEqual(window.opened.length, 1, url);
      }
    }),
  );

  it.live("closed between the handshake and the request: 4001", () =>
    Effect.gen(function* () {
      const { layer, window } = played();
      const request = yield* over(layer);
      const fiber = yield* refused(request("eth_requestAccounts"));
      window.tell({ event: "PopupLoaded", id: "hello" });
      yield* until(() => window.posted.length === 2);
      window.tell({ event: "PopupUnload" });
      assert.strictEqual((yield* Fiber.join(fiber)).code, 4001);
    }),
  );

  it.live("what is not of the protocol is no answer, and an answer to nobody is nothing", () =>
    Effect.gen(function* () {
      const { layer, window } = played();
      const request = yield* over(layer);
      const fiber = yield* refused(request("eth_requestAccounts"));
      for (const stray of [null, "hello", { event: "Other" }, { requestId: 4 }]) window.tell(stray);
      window.tell({ event: "PopupLoaded", id: "hello" });
      yield* until(() => window.posted.length === 2);
      const { id, sender } = window.posted[1];
      window.tell({ requestId: "another", sender, content: { failure: { code: 1, message: "" } } });
      window.tell({ requestId: id, sender, content: "nothing" });
      const error = yield* Fiber.join(fiber);
      assert.strictEqual(error.code, -32603);
      assert.include(error.message, "not of its protocol");
    }),
  );

  it.live("an answer sealed with other keys cannot be read", () =>
    Effect.gen(function* () {
      const { layer, window } = played();
      const request = yield* over(layer);
      const fiber = yield* refused(request("eth_requestAccounts"));
      window.tell({ event: "PopupLoaded", id: "hello" });
      yield* until(() => window.posted.length === 2);
      const { id, sender } = window.posted[1];
      const encrypted = { iv: new Uint8Array(12), cipherText: new Uint8Array(32).buffer };
      window.tell({ requestId: id, sender, content: { encrypted } });
      assert.include((yield* Fiber.join(fiber)).message, "cannot be read with the keys");
    }),
  );

  it.effect("an address that is no URL is a failure of the request", () =>
    Effect.gen(function* () {
      const request = yield* over(played().layer, Http.none, { url: "nowhere" });
      const error = yield* Effect.flip(request("eth_requestAccounts"));
      assert.include(error.message, "is not a URL");
    }),
  );

  it.effect("the layer goes: its window is closed, and what waits in it is 4900", () =>
    Effect.gen(function* () {
      const { layer, window } = played();
      const scope = yield* Scope.make();
      const request = yield* Scope.provide(over(layer), scope);
      const fiber = yield* refused(request("eth_requestAccounts"));
      yield* Scope.close(scope, Exit.void);
      assert.strictEqual((yield* Fiber.join(fiber)).code, 4900);
      assert.isTrue(window.closed);
    }),
  );
});

describe("CoinbaseWallet: a window that takes its time to open", () => {
  /** A popup the browser refuses once, and that then opens after a while. */
  const slow = (refusals: number) => {
    const windows: Array<{ closed: boolean }> = [];
    let asked = 0;
    const layer = Layer.succeed(Popup.Popup)({
      available: true,
      open: () =>
        Effect.gen(function* () {
          if (asked++ < refusals) return yield* new Popup.Refused({ message: "no" });
          yield* Effect.sleep(5);
          const window = { closed: false };
          windows.push(window);
          yield* Effect.addFinalizer(() => Effect.sync(() => void (window.closed = true)));
          return {
            post: () => Effect.void,
            focus: Effect.void,
            closed: Effect.sync(() => window.closed),
          };
        }),
    });
    return { layer, windows };
  };

  const built = (popup: Layer.Layer<Popup.Popup>) =>
    Effect.map(
      Layer.build(
        CoinbaseWallet.onPopup(options).pipe(
          Layer.provide([popup, Http.none.layer, KeyValueStore.layerMemory]),
        ),
      ),
      Context.get(CoinbaseWallet.CoinbaseWallet),
    );

  it.live("the button twice, and connecting again meanwhile, open one window", () =>
    Effect.gen(function* () {
      const { layer, windows } = slow(1);
      const app = yield* built(layer);
      const shown: Array<CoinbaseWallet.Blocked | undefined> = [];
      yield* Effect.forkChild(
        Stream.runForEach(app.blocked, (blocked) =>
          Effect.sync(() => void shown.push(Option.getOrUndefined(blocked))),
        ),
      );
      yield* until(() => shown.length === 1);
      const connecting = yield* refused(ask(app.provider)("eth_requestAccounts"));
      yield* until(() => shown.length === 2);
      const { open } = shown[1]!;
      yield* Effect.all([open, open, Effect.sleep(1).pipe(Effect.andThen(open))], {
        concurrency: "unbounded",
      }).pipe(Effect.forkChild);
      yield* refused(ask(app.provider)("eth_requestAccounts"));
      yield* until(() => windows.length > 0);
      yield* Effect.sleep(20);
      assert.deepStrictEqual(windows, [{ closed: false }]);
      yield* app.disconnect;
      assert.strictEqual((yield* Fiber.join(connecting)).code, 4001);
      assert.deepStrictEqual(windows, [{ closed: true }]);
    }),
  );

  it.live("two requests at once open one window", () =>
    Effect.gen(function* () {
      const { layer, windows } = slow(0);
      const app = yield* built(layer);
      yield* refused(ask(app.provider)("eth_requestAccounts"));
      yield* refused(ask(app.provider)("wallet_connect", [{ version: "1" }]));
      yield* until(() => windows.length > 0);
      yield* Effect.sleep(20);
      assert.strictEqual(windows.length, 1);
    }),
  );

  it.live("given up while it opens: it closes, and the request is over", () =>
    Effect.gen(function* () {
      const { layer, windows } = slow(0);
      const app = yield* built(layer);
      const connecting = yield* refused(ask(app.provider)("eth_requestAccounts"));
      yield* app.cancel;
      yield* until(() => windows.length > 0);
      yield* until(() => windows[0]!.closed);
      assert.strictEqual((yield* Fiber.join(connecting)).code, 4001);
    }),
  );
});

describe("CoinbaseWallet: in the click", () => {
  /** An app over a popup that says when it is asked for. */
  const App = (layer: Layer.Layer<Popup.Popup>, kept: Layer.Layer<KeyValueStore.KeyValueStore>) =>
    Signer.connected().pipe(
      Layer.provideMerge(Connection.layer()),
      Layer.provideMerge(CoinbaseWallet.wallets),
      Layer.provideMerge(CoinbaseWallet.onPopup(options)),
      Layer.provide([layer, Http.none.layer, kept]),
    );

  it.live("the popup is asked for before `runFork` returns: to connect, and to sign", () =>
    Effect.gen(function* () {
      const kept = store();
      yield* Effect.scoped(
        Effect.flatMap(page(yield* wallet(), kept.layer), (app) => app.ask("eth_requestAccounts")),
      );
      for (const [connected, layer, follows] of [
        [false, KeyValueStore.layerMemory, false],
        [true, kept.layer, false],
        // a page with a wallet button follows what waits
        [false, KeyValueStore.layerMemory, true],
        [true, kept.layer, true],
      ] as const) {
        const { layer: popup, window } = played();
        const services = yield* Layer.build(App(popup, layer));
        const run = Effect.runForkWith(services);
        if (follows) yield* Effect.provideContext(followed, services);
        const [listed] = yield* Effect.provideContext(Wallets.get, services);
        if (connected) {
          yield* Effect.provideContext(Connection.connect(listed!), services);
          assert.strictEqual(window.opened.length, 0);
          run(Signer.signMessage("hello"));
        } else {
          run(Connection.connect(listed!));
        }
        // nothing was awaited since the click
        assert.strictEqual(window.opened.length, 1);
      }
    }),
  );
});

describe("CoinbaseWallet: its secrets", () => {
  /** A store with a session whose private key and nodes are the marker. */
  const marked = (keep: (session: object) => string = JSON.stringify) => {
    const kept = store();
    const session = {
      keys: { private: marker, public: "30" },
      wallet: "30",
      accounts: [wire.alice],
      chain: 8453,
      chains: [{ id: 8453, url: `https://nodes.example.com/${marker}` }],
      capabilities: {},
    };
    kept.values.set("coinbase/keys.coinbase.com", keep(session));
    return kept.layer;
  };

  /** Runs a request that fails, and looks at all that came out of the page. */
  const failing = (
    kept: Layer.Layer<KeyValueStore.KeyValueStore>,
    http: Http.FakeHttp,
    request: Effect.Effect<unknown, unknown, Transport.Transport>,
  ) =>
    Effect.gen(function* () {
      const coinbase = yield* wallet();
      const popups = Layer.merge(coinbase.layer, http.layer);
      const app = yield* page({ ...coinbase, layer: popups }, kept);
      return yield* Effect.provide(request, Eip1193.bare(app.provider));
    }).pipe(
      Effect.withSpan("an app"),
      Effect.provideService(References.MinimumLogLevel, "Debug"),
      observed,
      Effect.tap((seen) => Effect.sync(() => assertSealed(seen))),
    );

  it.live("the node the wallet named is in no failure, log or span", () =>
    Effect.gen(function* () {
      const answers = [
        ({ url }: Http.Asked) => Effect.fail(new Error(`connect to ${url} failed`)),
        ({ url }: Http.Asked) => new Response(`no ${url}`, { status: 502 }),
        ({ url }: Http.Asked) =>
          Http.json({ jsonrpc: "2.0", id: 0, error: { code: -32000, message: `no ${url}` } }),
      ];
      for (const answer of answers) {
        const http = Http.make(answer);
        yield* failing(marked(), http, Eth.blockNumber());
        // it was asked, at the secret address
        assert.include(http.requests[0]!.url, marker);
        assert.notProperty(http.requests[0]!.headers, "traceparent");
      }
    }),
  );

  it.live("the private key is in no failure, log or span", () =>
    Effect.gen(function* () {
      const signing = Wallet.personalSign("0x00", alice);
      // a key that is none, and a session that cannot be read
      const { written } = yield* failing(marked(), Http.none, signing);
      assert.include(written, "do not fit together");
      const { logs } = yield* failing(
        marked((session) => `${JSON.stringify(session)} broken`),
        Http.none,
        signing,
      );
      assert.include(logs, "is no session");
    }),
  );

  it.live("the private key goes to the store, and nowhere else", () =>
    Effect.gen(function* () {
      const kept = store();
      const { layer, window } = played();
      const context = yield* Layer.build(
        CoinbaseWallet.onPopup(options).pipe(Layer.provide([layer, Http.none.layer, kept.layer])),
      );
      const { provider } = Context.get(context, CoinbaseWallet.CoinbaseWallet);
      const coinbase = yield* wallet();
      const app = yield* page(coinbase, kept.layer);
      yield* app.ask("eth_requestAccounts");
      const session = kept.values.get("coinbase/keys.coinbase.com")!;
      const { keys } = JSON.parse(session) as { readonly keys: { readonly private: string } };
      const fiber = yield* Effect.forkChild(codeOf(ask(provider)("personal_sign", ["0x00"])));
      yield* until(() => window.opened.length === 1);
      window.tell({ event: "PopupLoaded", id: "hello" });
      yield* until(() => window.posted.length === 2);
      assert.notInclude(JSON.stringify(window.posted), keys.private);
      assert.notInclude(String(window.opened[0]), keys.private);
      window.tell({ event: "PopupUnload" });
      yield* Fiber.join(fiber);
    }),
  );

  it.live(
    "a store that refuses is logged, without what it was given: the session is in memory",
    () =>
      Effect.gen(function* () {
        const written: Array<unknown> = [];
        const refusing = (method: string) => (key: string, value?: unknown) =>
          Effect.fail(
            new KeyValueStore.KeyValueStoreError({ message: `No ${String(value)}`, method, key }),
          );
        const Refusing = Layer.succeed(KeyValueStore.KeyValueStore)(
          KeyValueStore.makeStringOnly({
            get: () => Effect.undefined,
            set: refusing("set"),
            remove: refusing("remove"),
            clear: Effect.void,
            clearPrefix: () => Effect.void,
            size: Effect.succeed(0),
            keys: Effect.succeed([]),
          }),
        );
        const logger = Logger.make((log) => void written.push(log.message));
        yield* Effect.gen(function* () {
          const app = yield* page(yield* wallet(), Refusing);
          yield* app.ask("eth_requestAccounts");
          assert.deepStrictEqual(yield* app.ask("eth_accounts"), [wire.alice]);
          assert.isAbove(written.length, 0);
          // what it cannot remove is still there, and the log does not say the opposite
          const before = written.length;
          yield* app.disconnect;
          const [forgetting, ...more] = written.splice(before);
          assert.include(String(forgetting), "The store cannot forget the session with the wallet");
          assert.include(String(forgetting), "it is still there");
          assert.deepStrictEqual(more, []);
        }).pipe(Effect.provide(Logger.layer([logger])));
        for (const message of written) {
          assert.include(
            String(message),
            "The store cannot be written: the session with the wallet",
          );
          assert.notInclude(String(message), "private");
        }
      }),
  );

  it.live("a store that cannot be read is logged once, and is left alone from then on", () =>
    Effect.gen(function* () {
      const written: Array<string> = [];
      const done: Array<string> = [];
      const Unreadable = Layer.succeed(KeyValueStore.KeyValueStore)(
        KeyValueStore.makeStringOnly({
          get: (key) =>
            Effect.suspend(() => {
              done.push("get");
              return Effect.fail(
                new KeyValueStore.KeyValueStoreError({ message: marker, method: "get", key }),
              );
            }),
          set: () => Effect.sync(() => void done.push("set")),
          remove: () => Effect.sync(() => void done.push("remove")),
          clear: Effect.void,
          clearPrefix: () => Effect.void,
          size: Effect.succeed(0),
          keys: Effect.succeed([]),
        }),
      );
      const logger = Logger.make((log) => void written.push(String(log.message)));
      yield* Effect.gen(function* () {
        const app = yield* page(yield* wallet(), Unreadable);
        yield* app.ask("eth_requestAccounts");
        for (let times = 0; times < 3; times++) {
          assert.deepStrictEqual(yield* app.ask("eth_accounts"), [wire.alice]);
        }
        yield* app.disconnect;
        assert.deepStrictEqual(yield* app.ask("eth_accounts"), []);
      }).pipe(Effect.provide(Logger.layer([logger])));
      assert.strictEqual(written.length, 1);
      assert.include(written[0], "The store cannot be read: the session with the wallet");
      assert.notInclude(written[0], marker);
      // a session it does not know is not written over: only forgetting still goes there
      assert.deepStrictEqual(done, ["get", "remove"]);
    }),
  );

  it.live("what is no session is logged once", () =>
    Effect.gen(function* () {
      const written: Array<string> = [];
      const kept = store();
      kept.values.set("coinbase/keys.coinbase.com", "broken");
      const logger = Logger.make((log) => void written.push(String(log.message)));
      yield* Effect.gen(function* () {
        const app = yield* page(yield* wallet(), kept.layer);
        for (let times = 0; times < 3; times++) yield* app.ask("eth_accounts");
      }).pipe(Effect.provide(Logger.layer([logger])));
      assert.strictEqual(written.length, 1);
    }),
  );
});
