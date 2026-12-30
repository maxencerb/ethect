import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Layer, Scope, Stream } from "effect";
import { Wallets } from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";
import { ANNOUNCE, extension, page, REQUEST } from "./page.ts";

const metamask = extension("io.metamask", "MetaMask");
const rabby = extension("io.rabby", "Rabby");

/** Runs a program against the wallets of the page, built once. */
const browser = Effect.provide(Wallets.browser);

/** The ids of a list. */
const ids = (wallets: ReadonlyArray<Wallets.Wallet>) => wallets.map((wallet) => wallet.id);

/** Lets what is due in this turn of the event loop happen. */
const turn = Effect.yieldNow.pipe(Effect.repeat({ times: 3 }));

/** Every list `Wallets.changes` gives from now on, as they come. */
const watched = Effect.gen(function* () {
  const lists: Array<ReadonlyArray<string>> = [];
  yield* Effect.forkScoped(
    Stream.runForEach(Wallets.changes, (wallets) => Effect.sync(() => lists.push(ids(wallets)))),
  );
  yield* turn;
  return lists;
});

describe("Wallets.browser", () => {
  it.effect("lists the wallets that announce themselves, in the order they do", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.install(metamask);
      window.install(rabby);
      yield* Effect.gen(function* () {
        // they answered the request before the layer was built: no turn to wait for
        const wallets = yield* Wallets.get;
        assert.deepStrictEqual(ids(wallets), ["io.metamask", "io.rabby"]);
        const [first] = wallets;
        assert.strictEqual(first?.name, "MetaMask");
        assert.strictEqual(first?.icon, metamask.info.icon);
        assert.strictEqual(first?.kind, "extension");
        assert.strictEqual(yield* first!.provider, metamask.provider);
      }).pipe(browser);
    }),
  );

  it.effect("asks for them once, and says each change to who watches", () =>
    Effect.gen(function* () {
      const window = yield* page;
      let requests = 0;
      window.addEventListener(REQUEST, () => requests++);
      window.install(metamask);
      yield* Effect.gen(function* () {
        assert.strictEqual(requests, 1);
        const lists = yield* watched;
        // one that announces late: an extension that loads after the page
        window.install(rabby);
        yield* turn;
        assert.deepStrictEqual(lists, [["io.metamask"], ["io.metamask", "io.rabby"]]);
        assert.deepStrictEqual(ids(yield* Wallets.get), ["io.metamask", "io.rabby"]);
      }).pipe(browser);
    }),
  );

  it.effect("has the list changed when the announcement returns", () =>
    Effect.gen(function* () {
      const window = yield* page;
      yield* Effect.gen(function* () {
        assert.deepStrictEqual(yield* Wallets.get, []);
        window.install(metamask);
        assert.deepStrictEqual(ids(yield* Wallets.get), ["io.metamask"]);
      }).pipe(browser);
    }),
  );

  it.effect("lists a wallet once, however often it announces itself", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.install(metamask);
      window.install(rabby);
      yield* Effect.gen(function* () {
        const lists = yield* watched;
        // the same announcement again, as each request of another library on the page brings
        window.dispatchEvent(new Event(REQUEST));
        yield* turn;
        assert.deepStrictEqual(lists, [["io.metamask", "io.rabby"]]);
      }).pipe(browser);
    }),
  );

  it.effect("leaves an id to the wallet that had it first, and its name with it", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.install(metamask);
      window.install(rabby);
      yield* Effect.gen(function* () {
        const lists = yield* watched;
        const other = MockProvider.make([]);
        window.announce({ info: { ...metamask.info, name: "Another" }, provider: other });
        yield* turn;
        const wallets = yield* Wallets.get;
        assert.deepStrictEqual(
          wallets.map((wallet) => wallet.name),
          ["MetaMask", "Rabby"],
        );
        assert.strictEqual(yield* wallets[0]!.provider, metamask.provider);
        assert.strictEqual(lists.length, 1);
      }).pipe(browser);
    }),
  );

  it.effect("cuts the name of a wallet at 200 characters, and no character in two", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.install(extension("a", "a".repeat(200)));
      window.install(extension("b", "b".repeat(100_000)));
      window.install(extension("c", "🦊".repeat(100_000)));
      const names = (yield* browser(Wallets.get)).map(({ name }) => name);
      assert.deepStrictEqual(names, ["a".repeat(200), "b".repeat(200), "🦊".repeat(200)]);
    }),
  );

  it.effect("leaves out a wallet whose id is longer than the name of any site", () =>
    Effect.gen(function* () {
      const window = yield* page;
      const longest = `io.${"a".repeat(250)}`;
      window.install(extension(longest, "Longest"));
      window.install(extension(`${longest}a`, "Longer"));
      const wallets = yield* browser(Wallets.get);
      assert.deepStrictEqual(ids(wallets), [longest]);
    }),
  );

  it.effect("replaces a wallet that says its name or its icon again, and lists it once", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.install(metamask);
      window.install(rabby);
      yield* Effect.gen(function* () {
        const { provider } = metamask;
        // the same object each time: only what the wallet says of itself is new
        window.announce({ info: { ...metamask.info, name: "MetaMask Flask" }, provider });
        const [renamed, ...others] = yield* Wallets.get;
        assert.strictEqual(renamed?.name, "MetaMask Flask");
        assert.deepStrictEqual(ids(others), ["io.rabby"]);
        const icon = "data:image/svg+xml,<svg/>";
        window.announce({ info: { ...metamask.info, icon }, provider });
        const wallets = yield* Wallets.get;
        assert.deepStrictEqual(ids(wallets), ["io.metamask", "io.rabby"]);
        assert.deepStrictEqual([wallets[0]?.name, wallets[0]?.icon], ["MetaMask", icon]);
      }).pipe(browser);
    }),
  );

  it.effect("adds window.ethereum as the wallet `injected`, after one turn", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.ethereum = MockProvider.make([]);
      yield* Effect.gen(function* () {
        // not at once: a wallet that announces that object comes first
        assert.deepStrictEqual(yield* Wallets.get, []);
        const lists = yield* watched;
        assert.deepStrictEqual(lists, [["injected"]]);
        const [injected] = yield* Wallets.get;
        assert.strictEqual(injected?.name, "Browser wallet");
        assert.strictEqual(injected?.icon, undefined);
        assert.strictEqual(injected?.kind, "extension");
        assert.strictEqual(yield* injected!.provider, window.ethereum);
      }).pipe(browser);
    }),
  );

  it.effect("does not list window.ethereum when a wallet announces that object", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.ethereum = metamask.provider;
      window.install(metamask);
      window.install(rabby);
      yield* Effect.gen(function* () {
        const lists = yield* watched;
        assert.deepStrictEqual(lists, [["io.metamask", "io.rabby"]]);
      }).pipe(browser);
    }),
  );

  // Rabby, Rainbow and Ambire leave another object there than the one they announce.
  it.effect("does not list window.ethereum when a wallet announces another object", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.ethereum = MockProvider.make([]);
      window.install(rabby);
      yield* Effect.gen(function* () {
        const lists = yield* watched;
        assert.deepStrictEqual(lists, [["io.rabby"]]);
      }).pipe(browser);
    }),
  );

  it.effect("removes `injected` when a wallet announces itself later, whatever its object", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.ethereum = metamask.provider;
      for (const late of [metamask, rabby]) {
        yield* Effect.gen(function* () {
          const lists = yield* watched;
          window.announce(late);
          yield* turn;
          assert.deepStrictEqual(lists, [["injected"], [late.info.rdns]]);
        }).pipe(browser);
      }
    }),
  );

  it.effect("leaves out what is no announcement, and a window.ethereum that is no provider", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.ethereum = { isMetaMask: true };
      yield* Effect.gen(function* () {
        const lists = yield* watched;
        for (const detail of [
          undefined,
          null,
          "io.metamask",
          {},
          { info: metamask.info },
          { info: metamask.info, provider: {} },
          { info: metamask.info, provider: { request: "eth_accounts" } },
          { info: { ...metamask.info, rdns: 1 }, provider: metamask.provider },
          { info: { uuid: "1", rdns: "io.metamask" }, provider: metamask.provider },
        ]) {
          window.announce(detail);
        }
        window.dispatchEvent(new Event(ANNOUNCE));
        yield* turn;
        assert.deepStrictEqual(lists, [[]]);
        // an icon that is no text, or no icon at all, is no icon: the wallet is still one
        window.announce({ info: { ...rabby.info, icon: 1 }, provider: rabby.provider });
        const { icon: _icon, ...iconless } = metamask.info;
        window.announce({ info: iconless, provider: metamask.provider });
        const wallets = yield* Wallets.get;
        assert.deepStrictEqual(ids(wallets), ["io.rabby", "io.metamask"]);
        assert.isFalse(wallets.some((wallet) => "icon" in wallet));
      }).pipe(browser);
    }),
  );

  it.effect("reads an announcement once: what it was checked with is what is listed", () =>
    Effect.gen(function* () {
      const window = yield* page;
      /** An object whose parts are something else each time they are read. */
      const changing = (parts: {
        readonly [key: string]: readonly [unknown, ...Array<unknown>];
      }) => {
        const read = {};
        for (const [key, values] of Object.entries(parts)) {
          let times = 0;
          const get = () => values[Math.min(times++, values.length - 1)];
          Object.defineProperty(read, key, { enumerable: true, get });
        }
        return read;
      };
      const { info, provider } = metamask;
      yield* Effect.gen(function* () {
        const first = changing({
          rdns: [info.rdns, 7],
          name: [info.name, {}],
          icon: [info.icon, 7],
        });
        const then = { rdns: 7, name: {}, icon: 7 };
        window.announce(changing({ info: [first, then], provider: [provider, {}] }));
        const wallets = yield* Wallets.get;
        assert.deepStrictEqual(ids(wallets), ["io.metamask"]);
        assert.deepStrictEqual([wallets[0]?.name, wallets[0]?.icon], [info.name, info.icon]);
        assert.strictEqual(yield* wallets[0]!.provider, provider);
      }).pipe(browser);
    }),
  );

  it.effect("throws nothing when the page or a wallet does", () =>
    Effect.gen(function* () {
      const window = yield* page;
      Object.defineProperty(window, "ethereum", {
        get: () => {
          throw new Error("this page has a broken wallet");
        },
      });
      window.dispatchEvent = () => {
        throw new Error("this page cannot dispatch");
      };
      yield* Effect.gen(function* () {
        yield* turn;
        assert.deepStrictEqual(yield* Wallets.get, []);
        // an announcement whose detail cannot be read
        const hostile = new CustomEvent(ANNOUNCE);
        Object.defineProperty(hostile, "detail", {
          get: () => {
            throw new Error("this event cannot be read");
          },
        });
        EventTarget.prototype.dispatchEvent.call(window, hostile);
        assert.deepStrictEqual(yield* Wallets.get, []);
      }).pipe(browser);
    }),
  );

  it.effect("removes its listener when its scope closes", () =>
    Effect.gen(function* () {
      const window = yield* page;
      window.ethereum = MockProvider.make([]);
      const scope = yield* Scope.make();
      assert.strictEqual(window.listenerCount(ANNOUNCE), 0);
      const context = yield* Layer.buildWithScope(Wallets.browser, scope);
      assert.strictEqual(window.listenerCount(ANNOUNCE), 1);
      yield* Scope.close(scope, Exit.void);
      assert.strictEqual(window.listenerCount(ANNOUNCE), 0);
      // nothing is heard any more, and the turn it waited for never adds `injected`
      window.install(metamask);
      yield* turn;
      assert.deepStrictEqual(yield* Effect.provide(Wallets.get, context), []);
    }),
  );

  it.effect("does nothing until it is built", () =>
    Effect.gen(function* () {
      const window = yield* page;
      let requests = 0;
      window.addEventListener(REQUEST, () => requests++);
      void Wallets.browser;
      yield* turn;
      assert.strictEqual(requests, 0);
      assert.strictEqual(window.listenerCount(ANNOUNCE), 0);
    }),
  );

  it.effect("is an empty list for good where there is no window", () =>
    Effect.gen(function* () {
      assert.strictEqual(typeof window, "undefined");
      assert.deepStrictEqual(yield* Wallets.get, []);
      // the stream ends: nothing can ever announce itself
      const watching = yield* Effect.forkChild(Stream.runCollect(Wallets.changes));
      assert.deepStrictEqual(yield* Fiber.join(watching), [[]]);
    }).pipe(browser),
  );
});

describe("Wallets.browser: a page open in the app of a wallet", () => {
  const PHONE =
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/127.0 Mobile Safari/537.36";
  const COMPUTER =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/127.0";

  /** The wallets of a page: `ethereum` has the flags, `page` what the app adds. */
  const listed = (options: {
    readonly flags?: Record<string, unknown>;
    readonly agent?: string;
    readonly page?: Record<string, unknown>;
    readonly announced?: boolean;
  }) =>
    Effect.gen(function* () {
      const window = yield* page;
      const provider = Object.assign(MockProvider.make([]), options.flags);
      Object.assign(window, options.page, { navigator: { userAgent: options.agent ?? PHONE } });
      if (options.announced) window.install({ ...metamask, provider });
      else window.ethereum = provider;
      return yield* Effect.andThen(turn, Wallets.get).pipe(browser);
    }).pipe(Effect.scoped);

  /** Whether each of them is the host of the page. It is no extension then, and one if it is not. */
  const hosts = (options: Parameters<typeof listed>[0]) =>
    Effect.map(listed(options), (wallets) =>
      wallets.map(({ host = false, kind }) => {
        assert.strictEqual(kind, host ? undefined : "extension");
        return host;
      }),
    );

  it.effect("is told by the web view, by Coinbase Wallet and by Trust Wallet", () =>
    Effect.gen(function* () {
      const inside: ReadonlyArray<Parameters<typeof hosts>[0]> = [
        { page: { ReactNativeWebView: {} } },
        { page: { ReactNativeWebView: {} }, announced: true },
        { flags: { isCoinbaseBrowser: true } },
        { agent: `${PHONE} CoinbaseWalletRN/1.0` },
        { flags: { isTrust: true } },
      ];
      for (const options of inside) assert.deepStrictEqual(yield* hosts(options), [true]);
    }),
  );

  it.effect("has the name of its app, when it is known and says none itself", () =>
    Effect.gen(function* () {
      const web = { ReactNativeWebView: {} };
      const named: ReadonlyArray<readonly [string, Parameters<typeof hosts>[0]]> = [
        ["Coinbase Wallet", { flags: { isCoinbaseBrowser: true } }],
        ["Coinbase Wallet", { page: web, agent: `${PHONE} CoinbaseWalletRN/1.0` }],
        ["Trust Wallet", { flags: { isTrust: true } }],
        ["Browser wallet", { page: web }],
        ["Browser wallet", { page: web, flags: { isTrust: true } }],
        ["Browser wallet", { flags: { isTrust: true }, agent: COMPUTER }],
        ["Browser wallet", {}],
      ];
      for (const [name, options] of named) {
        const [wallet] = yield* listed(options);
        assert.deepInclude(wallet, { id: "injected", name });
      }
      // one that announces itself has the name it says
      const [announced] = yield* listed({ flags: { isCoinbaseBrowser: true }, announced: true });
      assert.strictEqual(announced?.name, metamask.info.name);
    }),
  );

  it.effect("is not an extension, on a computer or on a phone", () =>
    Effect.gen(function* () {
      const outside: ReadonlyArray<Parameters<typeof hosts>[0]> = [
        {},
        { announced: true },
        { flags: { isMetaMask: true, isBraveWallet: true } },
        { flags: { isCoinbaseWallet: true }, agent: COMPUTER },
        { flags: { isTrust: true, isTrustWallet: true }, agent: COMPUTER },
      ];
      for (const options of outside) assert.deepStrictEqual(yield* hosts(options), [false]);
    }),
  );

  it.effect("lists a wallet whose flags throw", () =>
    Effect.gen(function* () {
      const window = yield* page;
      const provider = MockProvider.make([]);
      Object.defineProperty(provider, "isCoinbaseBrowser", {
        get: () => {
          throw new Error("not yours to read");
        },
      });
      window.install({ ...metamask, provider });
      const wallets = yield* Wallets.get.pipe(browser);
      assert.deepStrictEqual(ids(wallets), ["io.metamask"]);
      assert.isUndefined(wallets[0]?.host);
    }),
  );

  it.effect("has window.ethereum in the list as soon as the layer is built", () =>
    Effect.gen(function* () {
      const window = yield* page;
      Object.assign(window, { ReactNativeWebView: {}, ethereum: metamask.provider });
      yield* Effect.gen(function* () {
        const [injected] = yield* Wallets.get;
        assert.strictEqual(injected?.id, "injected");
        assert.isTrue(injected?.host);
        // it announces itself later: under its own name, and the host still
        window.announce(metamask);
        const wallets = yield* Wallets.get;
        assert.deepStrictEqual(ids(wallets), ["io.metamask"]);
        assert.isTrue(wallets[0]?.host);
      }).pipe(browser);
    }),
  );
});
