import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { type ComponentType, StrictMode } from "react";
import { Address, type Eip1193, Transport } from "../../src/index.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import * as FakeNode from "../call/fakeNode.ts";
import { programs } from "../harness/page.ts";
import { browser } from "./browser.ts";
import { asked, eventually } from "./ethect.ts";

// The files of `guides/wallet-selection`, taken from the page and rendered by React, in a browser
// with the wallets of the test in it. No request reaches a node: the page only connects.

const [alice, bob] = TestSigner.accounts;

/** A visit: the files of the page are loaded, and its component is rendered. */
const visit = Effect.gen(function* () {
  const { WalletPicker, runtime } = yield* programs<{
    readonly WalletPicker: ComponentType;
    readonly runtime: { readonly disposeEffect: Effect.Effect<void> };
  }>("guides/wallet-selection", [
    "app.ts",
    "wallet.ts",
    "ethect.tsx",
    "Account.tsx",
    "WalletPicker.tsx",
  ]);
  yield* Effect.addFinalizer(() => runtime.disposeEffect);
  return (
    <StrictMode>
      <WalletPicker />
    </StrictMode>
  );
});

const walletOf = (options: Partial<TestWallet.Options> = {}) =>
  TestWallet.make({ accounts: [alice], ...options }).pipe(
    Effect.provideService(Transport.Transport, FakeNode.make({ chainId: 1 }).transport),
  );

describe("guides/wallet-selection", () => {
  it.live("a click, the account, another account, another chain and back, a disconnect", () =>
    Effect.gen(function* () {
      const wallet = yield* walletOf();
      const page = yield* browser({ wallets: [wallet] });
      yield* page.render(yield* visit);
      yield* page.click("Test wallet");
      yield* page.shows(Address.checksum(alice));
      assert.notInclude(page.text(), "Switch");

      yield* wallet.setAccounts([bob]);
      yield* page.shows(Address.checksum(bob));
      yield* wallet.setChain(8453);
      yield* page.click("Switch to Ethereum");
      yield* eventually(() => !page.text().includes("Switch"));

      yield* page.click("Disconnect");
      yield* page.shows("Test wallet");
    }),
  );

  it.live("a refusal says nothing, and the next visit asks with no prompt", () =>
    Effect.gen(function* () {
      let approves = false;
      const wallet = yield* walletOf({
        permitted: false,
        // long enough to see that the page waits
        approve: () =>
          Effect.delay(
            Effect.sync(() => approves),
            "50 millis",
          ),
      });
      const page = yield* browser({ wallets: [wallet] });
      yield* Effect.gen(function* () {
        yield* page.render(yield* visit);
        yield* page.click("Test wallet");
        yield* page.shows("Confirm in your wallet");
        yield* eventually(() => page.text() === "Test wallet");
        approves = true;
        yield* page.click("Test wallet");
        yield* page.shows(Address.checksum(alice));
      }).pipe(Effect.scoped);

      const before = (yield* asked(wallet)).length;
      yield* page.render(yield* visit);
      yield* page.shows(Address.checksum(alice));
      assert.deepStrictEqual((yield* asked(wallet)).slice(before), ["eth_accounts", "eth_chainId"]);
    }),
  );

  it.live("a wallet that fails says why, and a page with no wallet says so", () =>
    Effect.gen(function* () {
      yield* Effect.gen(function* () {
        const page = yield* browser({});
        yield* page.render(yield* visit);
        yield* page.shows("Install a wallet");
      }).pipe(Effect.scoped);

      const wallet = yield* walletOf();
      const provider: Eip1193.Provider = {
        ...wallet.provider,
        request: () => Promise.reject(Object.assign(new Error("Already asking"), { code: -32002 })),
      };
      const page = yield* browser({ wallets: [{ ...wallet, provider }] });
      yield* page.render(yield* visit);
      yield* page.click("Test wallet");
      yield* page.shows("could not connect: Already asking");
    }),
  );

  it.live("a click on another wallet takes over from the one that was asked", () =>
    Effect.gen(function* () {
      const silent = yield* walletOf({ permitted: false, approve: () => Effect.never });
      const wallet = yield* walletOf();
      const other = { ...silent, wallet: { ...silent.wallet, id: "silent", name: "Silent" } };
      const page = yield* browser({ wallets: [other, wallet] });
      yield* page.render(yield* visit);
      yield* page.click("Silent");
      yield* page.shows("Confirm in your wallet");
      yield* page.click("Test wallet");
      yield* page.shows(Address.checksum(alice));
    }),
  );
});
