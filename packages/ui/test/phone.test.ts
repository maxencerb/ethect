// @vitest-environment happy-dom
/** The phone that shows the page, and the app of the wallet that opens by itself. */
import { afterEach, assert, beforeEach, describe, it, vi } from "@effect/vitest";
import { Effect } from "effect";
import { systemOf } from "../src/internal/phone.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { page, showing, state, turn, watched } from "./app.ts";

const browser = (userAgent: string, maxTouchPoints = 0) =>
  systemOf({ userAgent, maxTouchPoints } as Navigator);

describe("the system", () => {
  it("is the one of the phone, and an iPad is one", () => {
    const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1";
    assert.strictEqual(
      browser("Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/143", 5),
      "android",
    );
    assert.strictEqual(browser("Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X)", 5), "ios");
    assert.strictEqual(browser(mac, 5), "ios");
    assert.strictEqual(browser(mac), "other");
    // a computer with a screen that is touched is a computer
    assert.strictEqual(browser("Mozilla/5.0 (Windows NT 10.0; Win64) Chrome/143", 10), "other");
  });
});

describe("openApp", () => {
  /** The links that were followed. */
  let followed: Array<string> = [];
  let isActive = true;
  beforeEach(() => {
    followed = [];
    isActive = true;
    Object.defineProperty(navigator, "userActivation", {
      configurable: true,
      get: () => ({ isActive }),
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      followed.push([this.href, this.target, this.rel].join(" "));
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, "userActivation");
    vi.restoreAllMocks();
  });
  const openApp = Effect.andThen(
    WalletUi.WalletUi.use((ui) => ui.openApp),
    turn,
  );
  const pick = Effect.andThen(
    WalletUi.WalletUi.use((ui) => ui.pick("phone")),
    turn,
  );
  const link = "https://phone.example/wc?uri=1";

  it.effect("follows the link of a code, once for each request", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        yield* watched;
        yield* openApp;
        yield* pick;
        yield* openApp;
        assert.deepStrictEqual(followed, []);
        yield* phone.code(link);
        yield* openApp;
        yield* openApp;
        assert.deepStrictEqual(followed, [`${link} _blank noopener noreferrer`]);
        // that code may be in the app by now: closing the list does not give it up
        yield* WalletUi.WalletUi.use((ui) => ui.leave);
        assert.strictEqual((yield* state).picked?.wallet, "phone");
        assert.deepStrictEqual(phone.did, []);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  it.effect("is one more way, beside a press on the wallet, which follows the link each time", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      const openWallet = Effect.andThen(
        WalletUi.WalletUi.use((ui) => ui.openWallet),
        turn,
      );
      yield* Effect.gen(function* () {
        yield* openWallet;
        yield* pick;
        yield* phone.code();
        yield* openWallet;
        assert.deepStrictEqual(followed, [], "a code with no link opens nothing");
        yield* phone.code(link);
        yield* openWallet;
        yield* openWallet;
        yield* openApp;
        assert.lengthOf(followed, 2);
        yield* WalletUi.WalletUi.use((ui) => ui.leave);
        assert.strictEqual((yield* state).picked?.wallet, "phone", "the app may have the code");
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  it.effect("does nothing once the press is too old, and leaves the code to be given up", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        yield* watched;
        yield* pick;
        yield* phone.code(link);
        isActive = false;
        yield* openApp;
        assert.deepStrictEqual(followed, []);
        // a press later on: it is opened then
        isActive = true;
        yield* openApp;
        assert.lengthOf(followed, 1);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  /** The links that the page itself was sent to. */
  const sent = () => {
    const went: Array<string> = [];
    vi.spyOn(window, "location", "get").mockReturnValue(
      Object.defineProperty({} as Location, "href", {
        set: (href: string) => {
          went.push(href);
        },
      }),
    );
    return went;
  };
  const opens = (link: string) =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        yield* watched;
        yield* pick;
        yield* phone.code(link);
        yield* openApp;
      }).pipe(page({ wallets: [phone.wallet] }));
    });

  it.effect("opens an app by a scheme of its own in the page, and a site in a tab", () =>
    Effect.gen(function* () {
      const went = sent();
      yield* opens("phone://main/wc?uri=1");
      assert.deepStrictEqual([went, followed], [["phone://main/wc?uri=1"], []]);
      yield* opens("HTTPS://phone.example/wc?uri=1");
      assert.lengthOf(went, 1);
      assert.deepStrictEqual(followed, [`${link} _blank noopener noreferrer`]);
    }),
  );

  it.effect("follows no link that a browser would run in the page", () =>
    Effect.gen(function* () {
      const went = sent();
      for (const script of [
        "javascript:void 0",
        " JavaScript:void 0",
        "java\nscript:void 0",
        "vbscript:void 0",
        "data:text/html,a",
        "blob:https://example.com/1",
      ]) {
        yield* opens(script);
        assert.deepStrictEqual([went, followed], [[], []], script);
      }
    }),
  );

  it.effect("gives a code up that no app was opened with", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        yield* watched;
        yield* pick;
        yield* phone.code(link);
        isActive = false;
        yield* openApp;
        yield* WalletUi.WalletUi.use((ui) => ui.leave);
        assert.isNull((yield* state).picked);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );
});
