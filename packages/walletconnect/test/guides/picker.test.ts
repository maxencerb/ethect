import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import * as Address from "@ethect/core/Address";
import * as Transport from "@ethect/core/Transport";
import { TestWallet } from "@ethect/core/testing";
import * as FakeNode from "../../../core/test/call/fakeNode.ts";
import { type Browser, browser } from "../../../core/test/guides/browser.ts";
import { eventually } from "../../../core/test/guides/ethect.ts";
import { programs } from "../../../core/test/harness/page.ts";
import { account, phone } from "../harness/person.ts";
import { reown } from "../harness/reown.ts";

// The files of `walletconnect/guides/picker` beside those of `guides/wallet-selection`, rendered by
// React. A phone scans the code the page draws, on the relay of this package.

type Component = Parameters<Browser["open"]>[number];

/** A code is drawn as its text. */
const drawn = (code: string) =>
  code.replace(
    /import \{ QRCodeSVG \} from "qrcode.react";/,
    "const QRCodeSVG = ({ value }: { value: string }) => `[${value}]`;",
  );

/** A visit: the files of the pages are loaded. */
const visit = Effect.gen(function* () {
  const files = yield* programs<{
    readonly default: Component;
    readonly Offline: Component;
    readonly runtime: { readonly disposeEffect: Effect.Effect<void> };
  }>(
    "walletconnect/guides/picker",
    [
      "walletconnect.ts",
      "app.ts",
      "ScanCode.tsx",
      "Offline.tsx",
      "App.tsx",
      "guides/wallet-selection/wallet.ts",
      "guides/wallet-selection/ethect.tsx",
      "guides/wallet-selection/Account.tsx",
      "guides/wallet-selection/WalletPicker.tsx",
    ],
    undefined,
    undefined,
    drawn,
  );
  yield* Effect.addFinalizer(() => files.runtime.disposeEffect);
  return { App: files.default, Offline: files.Offline };
});

const code = (page: Browser) => /\[(wc:[^\]]+)\]/.exec(page.text())?.[1];
const shown = (page: Browser) =>
  Effect.map(
    eventually(() => code(page) !== undefined),
    () => code(page)!,
  );

describe("walletconnect/guides/picker", () => {
  it.live("a code, a no, a code that is closed, a yes, the next visit with no code", () =>
    Effect.gen(function* () {
      yield* reown;
      const theirs = yield* phone();
      const page = yield* browser({});
      yield* Effect.gen(function* () {
        const { App } = yield* visit;
        yield* page.open(App);
        yield* page.click("WalletConnect");
        yield* page.shows("One moment…");
        theirs.says("no");
        yield* theirs.scan(yield* shown(page));
        yield* eventually(() => page.text() === "WalletConnect");

        yield* page.click("WalletConnect");
        yield* shown(page);
        yield* page.click("Close");
        yield* eventually(() => page.text() === "WalletConnect");

        theirs.says("yes");
        yield* page.click("WalletConnect");
        yield* theirs.scan(yield* shown(page));
        yield* page.shows(Address.checksum(account));
        assert.isUndefined(code(page));
      }).pipe(Effect.scoped);

      const { App } = yield* visit;
      yield* page.open(App);
      yield* page.shows(Address.checksum(account));
      yield* page.click("Disconnect");
      yield* page.shows("WalletConnect");
      yield* eventually(() => theirs.asked.length === 2);
      assert.deepStrictEqual(theirs.asked, ["Example", "Example"]);
    }),
  );

  it.live("says that the relay cannot be reached, and goes on with another wallet", () =>
    Effect.gen(function* () {
      const { reachable } = yield* reown;
      yield* reachable(false);
      const wallet = yield* TestWallet.make({ accounts: [account] }).pipe(
        Effect.provideService(Transport.Transport, FakeNode.make({ chainId: 1 }).transport),
      );
      const page = yield* browser({ wallets: [wallet] });
      const { App, Offline } = yield* visit;
      yield* page.open(App, Offline);
      yield* page.click("WalletConnect");
      yield* page.shows("WalletConnect cannot be reached");
      yield* page.shows("One moment…");
      yield* page.click("Test wallet");
      yield* page.shows(Address.checksum(account));
      assert.notInclude(page.text(), "One moment…");
    }),
  );
});
