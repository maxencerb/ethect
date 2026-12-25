import { assert } from "@effect/vitest";
import { Context, Deferred, Effect, Exit, Scope } from "effect";
import type { ComponentType } from "react";
import { anvil as local } from "../../src/chains.ts";
import { Popup } from "../../src/coinbase.ts";
import { Address, Amount, Call, Chain } from "../../src/index.ts";
import { AnvilNode, TestCoinbase, TestSigner } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import { programs } from "../harness/page.ts";
import { browser } from "./browser.ts";

// The files of `guides/coinbase-wallet`, taken from the page and rendered by React, in a window of
// happy-dom. What `window.open` gives there is a window of `TestCoinbase`.

const [alice, shop] = TestSigner.accounts;
const price = Amount.ether / 1000n;

/** Coinbase Wallet, for a page that calls `window.open`. */
const installed = Effect.fnUntraced(function* (
  approve: NonNullable<TestCoinbase.Options["approve"]> = () => true,
) {
  const { httpUrl } = yield* AnvilNode.AnvilNode;
  const chain = Chain.make({ ...local, rpc: { http: [httpUrl] } });
  const coinbase = yield* TestCoinbase.make({ accounts: [alice], chains: [chain], approve });
  const page = yield* browser({});
  const context = yield* Effect.context<Scope.Scope>();
  const windows = yield* Popup.Popup.pipe(Effect.provide(coinbase.layer));

  const open = (url: URL) => {
    const scope = Scope.forkUnsafe(Context.get(context, Scope.Scope));
    const tell = (data: unknown) =>
      void window.dispatchEvent(
        Object.assign(new Event("message"), { data, origin: url.origin, source: shown }),
      );
    const opened = Effect.runSyncExit(Scope.provide(windows.open(url, tell), scope));
    if (Exit.isFailure(opened)) return null;
    const { closed, post } = opened.value;
    const shown = {
      focus: () => {},
      close: () => void Effect.runFork(Scope.close(scope, Exit.void)),
      postMessage: (message: unknown) => Effect.runSync(post(message)),
      get closed() {
        return Effect.runSync(closed);
      },
    };
    return shown;
  };
  Object.assign(window, { open });

  /** The page as it is once it is loaded, and loaded again. Its programs end with the test. */
  const visit = Effect.gen(function* () {
    const { Checkout, runtime } = yield* programs<{
      readonly Checkout: ComponentType;
      readonly runtime: { readonly disposeEffect: Effect.Effect<void> };
    }>(
      "guides/coinbase-wallet",
      [
        "app.ts",
        "pay.ts",
        "guides/wallet-selection/wallet.ts",
        "guides/wallet-selection/ethect.tsx",
        "guides/wallet-selection/Account.tsx",
        "guides/wallet-selection/WalletPicker.tsx",
        "PopupButton.tsx",
        "PayButton.tsx",
        "Checkout.tsx",
      ],
      // the node of the test in place of those of Base
      `import * as Chain from "../../../src/chain/Chain.ts";
       import { anvil } from "../../../src/chains.ts";
       export const base = Chain.make({ ...anvil, rpc: { http: [${JSON.stringify(httpUrl)}] } });`,
      {},
      // Each visit has a `Tx.Once` of its own, as a page that is loaded again has: two clicks of one
      // page share an answer, and here the page before goes on.
      // The address is the one the reader writes, and `base` is what the page tells them to write in the
      // files of the picker.
      (code) =>
        code
          .replace(
            "Tx.Once.page",
            "Layer.provide(Layer.effect(Tx.Once)(Tx.Once.useSync((once) => ({ ...once }))), Tx.Once.page)",
          )
          .replace("0x…", shop)
          .replaceAll(/\bmainnet\b/g, "base"),
    );
    yield* Effect.addFinalizer(() => runtime.disposeEffect);
    return <Checkout />;
  });
  const connect = Effect.gen(function* () {
    yield* page.click("Coinbase Wallet (passkey)");
    yield* page.shows(Address.checksum(alice));
    assert.notInclude(page.text(), "Switch to");
  });
  /** What the shop was paid, in payments. */
  const paid = Effect.map(Call.balance(shop), (now) => (now - 10_000n * Amount.ether) / price);
  return { coinbase, connect, page, paid, visit };
});

/** Pays once, and waits for a click when the browser blocks the window. */
const paysOnce = Effect.gen(function* () {
  const { coinbase, connect, page, paid, visit } = yield* installed();
  const first = yield* visit;
  yield* Effect.gen(function* () {
    yield* page.render(first);
    yield* connect;
    yield* coinbase.close;
    yield* coinbase.block(true);
    yield* page.click("Pay");
    yield* page.shows("blocked the popup");
    yield* page.click("Cancel");
    yield* page.shows("Not paid");

    yield* page.click("Pay");
    yield* page.shows("blocked the popup");
    yield* coinbase.block(false);
    yield* page.click("Continue in Coinbase Wallet");
    yield* page.shows("Paid");
    assert.strictEqual(yield* paid, 1n);
  }).pipe(Effect.scoped);

  // the same order after a reload: nothing more is signed
  const before = yield* coinbase.opened;
  yield* page.render(yield* visit);
  yield* page.shows(Address.checksum(alice));
  yield* page.click("Pay");
  yield* page.shows("Paid");
  assert.deepStrictEqual([yield* paid, yield* coinbase.opened], [1n, before]);
});

/** A page that is reloaded while the window asks for the payment, and what they say there after. */
const reloaded = (yes: boolean) =>
  Effect.gen(function* () {
    const asked = yield* Deferred.make<void>();
    const answer = yield* Deferred.make<boolean>();
    const { coinbase, connect, page, paid, visit } = yield* installed(({ method }) =>
      method === "eth_sendTransaction"
        ? Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer))
        : true,
    );
    const before = yield* paid;
    const first = yield* visit;
    yield* Effect.gen(function* () {
      yield* page.render(first);
      yield* connect;
      yield* page.click("Pay");
      yield* Deferred.await(asked);
    }).pipe(Effect.scoped);
    yield* page.leave;

    yield* page.render(yield* visit);
    yield* page.shows(Address.checksum(alice));
    const opened = yield* coinbase.opened;
    yield* page.click("Pay");
    yield* page.shows("This may be paid");
    assert.strictEqual(yield* coinbase.opened, opened);

    yield* Deferred.succeed(answer, yes);
    if (yes) {
      // it was sent, though the page that asked is gone
      yield* Effect.repeat(paid, { until: (now) => now > before });
    } else {
      yield* page.click("It is not there");
      yield* page.click("Pay");
      yield* page.shows("Not paid"); // the wallet is asked again, and they say no again
    }
    assert.strictEqual(yield* paid, yes ? before + 1n : before);
  });

anvil("guides/coinbase-wallet", (it) => {
  // One after the other: a file runs one page at a time.
  it.effect("pays once, through a window that is blocked, and through a reload", () =>
    Effect.gen(function* () {
      yield* Effect.scoped(paysOnce);
      yield* Effect.scoped(reloaded(true));
      yield* Effect.scoped(reloaded(false));
    }),
  );
});
