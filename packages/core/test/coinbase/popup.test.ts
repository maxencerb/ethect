import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Layer } from "effect";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { CoinbaseWallet, Popup } from "../../src/coinbase.ts";
import { Wallets } from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";
import * as Http from "../ens/fakeHttp.ts";
import { page as inPage } from "../wallets/page.ts";
import { options } from "./app.ts";

const url = new URL("https://keys.coinbase.com/connect?a=b");

/** The window of a page, whose `open` gives `popup`, or what a browser that refuses gives. */
const browser = Effect.fnUntraced(function* (refusal?: { readonly gives: unknown }) {
  const page = yield* inPage;
  const popup = {
    closed: false,
    focused: 0,
    posted: [] as Array<readonly [unknown, string]>,
    focus: () => void popup.focused++,
    close: () => void (popup.closed = true),
    postMessage: (message: unknown, origin: string) => void popup.posted.push([message, origin]),
  };
  const opened: Array<ReadonlyArray<unknown>> = [];
  Object.assign(page, {
    innerWidth: 1280,
    innerHeight: 800,
    screenX: 10,
    screenY: 20,
    open: (...args: ReadonlyArray<unknown>) => {
      opened.push(args);
      return refusal === undefined ? popup : refusal.gives;
    },
  });
  /** A message a window posts to the page: the popup, or another one. */
  const say = (origin: string, data: unknown, source: unknown = popup) =>
    page.dispatchEvent(
      Object.defineProperty(new MessageEvent("message", { origin, data }), "source", {
        value: source,
      }),
    );
  return { page, popup, opened, say };
});

const open = (receive: (message: unknown) => void) =>
  Popup.Popup.use((popup) => popup.open(url, receive)).pipe(Effect.provide(Popup.browser));

describe("Popup.browser", () => {
  it.effect("opens a window in the middle of the page, and closes it with the scope", () =>
    Effect.gen(function* () {
      const { opened, page, popup } = yield* browser();
      yield* Effect.scoped(
        Effect.gen(function* () {
          const window = yield* open(() => {});
          const [address, name, features] = opened[0]!;
          assert.strictEqual(String(address), url.href);
          assert.match(String(name), /^wallet_/);
          assert.strictEqual(features, "width=420, height=700, left=440, top=70");
          assert.strictEqual(popup.focused, 1);
          yield* window.focus;
          assert.strictEqual(popup.focused, 2);
          assert.isFalse(yield* window.closed);
          assert.strictEqual(page.listenerCount("message"), 1);
        }),
      );
      assert.isTrue(popup.closed);
      assert.strictEqual(page.listenerCount("message"), 0);
    }),
  );

  it.effect("hears the origin it opened, and no other, and posts to that one alone", () =>
    Effect.gen(function* () {
      const { popup, say } = yield* browser();
      const heard: Array<unknown> = [];
      const window = yield* open((message) => heard.push(message));
      say("https://evil.example.com", "stolen");
      say("https://keys.coinbase.com.example.com", "stolen");
      say("https://keys.coinbase.com", "mine");
      assert.deepStrictEqual(heard, ["mine"]);
      yield* window.post({ hello: "there" });
      assert.deepStrictEqual(popup.posted, [[{ hello: "there" }, "https://keys.coinbase.com"]]);
    }),
  );

  it.effect("hears the window it opened, and no other of the same wallet", () =>
    Effect.gen(function* () {
      const { say } = yield* browser();
      const heard: Array<unknown> = [];
      yield* open((message) => heard.push(message));
      // an old popup that closes, or a frame of the wallet, then a message with no window
      for (const other of [{}, null]) {
        say("https://keys.coinbase.com", { event: "PopupUnload" }, other);
      }
      assert.deepStrictEqual(heard, []);
      say("https://keys.coinbase.com", { event: "PopupUnload" });
      assert.strictEqual(heard.length, 1);
    }),
  );

  // a browser gives `null`, an extension that blocks popups may give anything that is no window
  for (const gives of [null, undefined, false]) {
    it.effect(`${gives} for a window is \`Popup.Refused\`, and nothing listens any more`, () =>
      Effect.gen(function* () {
        const { page } = yield* browser({ gives });
        const error = yield* Effect.scoped(Effect.flip(open(() => {})));
        assert.strictEqual(error._tag, "PopupRefused");
        assert.instanceOf(error, Popup.Refused);
        assert.strictEqual(page.listenerCount("message"), 0);
      }),
    );
  }

  it.effect("refused in a click, it says what the person can do: of the page, and of a frame", () =>
    Effect.gen(function* () {
      const { page } = yield* browser({ gives: null });
      Object.assign(page, { parent: page, navigator: { userActivation: { isActive: true } } });
      const said = Effect.scoped(Effect.flip(open(() => {})));
      const alone = yield* said;
      assert.isTrue(alone.clicked);
      assert.include(alone.message, "allow popups for this page");
      assert.notInclude(alone.message, "frame");
      Object.assign(page, { parent: {} });
      assert.include((yield* said).message, "outside of the frame");
    }),
  );

  it.effect("on a server it is refused too", () =>
    Effect.gen(function* () {
      assert.strictEqual((yield* Effect.flip(open(() => {})))._tag, "PopupRefused");
    }),
  );
});

describe("CoinbaseWallet.wallets", () => {
  const listed = Effect.flatMap(
    Layer.build(
      CoinbaseWallet.wallets.pipe(
        Layer.provide(CoinbaseWallet.layer(options)),
        Layer.provide([Http.none.layer, KeyValueStore.layerMemory]),
      ),
    ),
    (context) => Context.get(context, Wallets.Wallets).get,
  );

  it.effect("is one wallet, in a browser", () =>
    Effect.gen(function* () {
      yield* browser();
      const [wallet, ...others] = yield* listed;
      assert.deepInclude(wallet, {
        id: CoinbaseWallet.id,
        name: "Coinbase Wallet (passkey)",
        kind: "passkey",
      });
      assert.isUndefined(wallet!.host);
      assert.deepStrictEqual(others, []);
    }),
  );

  it.effect("is empty on a server, and nothing opens", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* listed, []);
    }),
  );

  it.effect("over a popup of your own, is empty where that one opens nothing", () =>
    Effect.gen(function* () {
      for (const available of [false, true]) {
        const popup = Layer.succeed(Popup.Popup)({ available, open: () => Effect.never });
        const context = yield* Layer.build(
          CoinbaseWallet.wallets.pipe(
            Layer.provideMerge(CoinbaseWallet.onPopup(options)),
            Layer.provide([popup, Http.none.layer, KeyValueStore.layerMemory]),
          ),
        );
        const { get } = Context.get(context, Wallets.Wallets);
        assert.strictEqual((yield* get).length, available ? 1 : 0);
        assert.strictEqual(Context.get(context, CoinbaseWallet.CoinbaseWallet).listed, available);
      }
      // the browser's own, on a server
      const { available } = yield* Effect.provide(Popup.Popup, Popup.browser);
      assert.isFalse(available);
    }),
  );

  it.effect("is empty in the browser of Coinbase's own app, which is the host of the page", () =>
    Effect.gen(function* () {
      const { page } = yield* browser();
      page.ethereum = Object.assign(MockProvider.make([]), { isCoinbaseBrowser: true });
      assert.deepStrictEqual(yield* listed, []);
      page.ethereum = undefined;
      Object.assign(page, { navigator: { userAgent: "Mozilla/5.0 CoinbaseWalletRN/1.0" } });
      assert.deepStrictEqual(yield* listed, []);
    }),
  );
});
