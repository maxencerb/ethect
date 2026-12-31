/** What the list does with a press, an answer, and the time that passes. */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { Story } from "effect/ui/testing";
import { CopyCode, Pick, Tell } from "../src/internal/commands.ts";
import type { State } from "../src/internal/data.ts";
import { Step, WalletListMessage as Message } from "../src/headless/list.def.ts";
import { nameOf, walletOf } from "../src/internal/look/wallets.ts";
import { WalletList, WalletListEvents as Events } from "../src/headless/WalletList.ts";
import { alice } from "./app.ts";
import {
  aPhone,
  any,
  app,
  asked,
  code,
  connected,
  disconnected,
  extension,
  failed,
  known,
  passkey,
  phone,
  reconnecting,
  refusedWindow,
  waits,
} from "./states.ts";

const { Focus } = HtmlCommand;
const focused = { found: true };
/** The service did what it was told. */
const done = Component.noop;
const says = (state: Partial<State> = {}) => Message.ChangedState({ state: known(state) });
const press = (id: string) => Message.ClickedWallet({ id });
const yes = (wallet = "one") => Events.Connected({ wallet, accounts: [alice], chainId: 1 });
const leave = Tell.make({ what: "leave" });
const openApp = Tell.make({ what: "openApp" });
const handOver = Tell.make({ what: "handOver" });
const loadMore = Tell.make({ what: "loadMore" });

/** The list in a page, with nobody connected. */
const inPage = (state: Partial<State> = {}) =>
  Effect.map(Story.make(WalletList, {}), (s) => s.send(says(state)));
/** The list in a dialog, which takes the focus as it comes. */
const inDialog = (state: Partial<State> = {}) =>
  Effect.map(Story.make(WalletList, { inDialog: true }), (s) =>
    s.send(says(state)).resolve(Focus, focused),
  );

describe("as the list opens", () => {
  it.effect("the wallet they used last comes first, the others as the app says", () =>
    Effect.gen(function* () {
      const s = yield* inPage({ connection: disconnected("phone") });
      assert.deepStrictEqual(s.model.order, ["phone", "one", "two", "key", "wc"]);
    }),
  );

  it.effect("it leaves the focus where it is in a page", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.expectNone();
    }),
  );

  it.effect("it is on the screen of the wallet that is asked, whoever asked it", () =>
    Effect.gen(function* () {
      const byHand = yield* inPage(asked("phone"));
      assert.deepStrictEqual(byHand.model.step, Step.Wallet({ id: "phone" }));
      const byTheApp = yield* inPage({ connection: { _tag: "Connecting", wallet: "one" } });
      assert.deepStrictEqual(byTheApp.model.step, Step.Wallet({ id: "one" }));
    }),
  );

  it.effect("a failure that nobody saw is over", () =>
    Effect.gen(function* () {
      const s = yield* inPage(failed("one"));
      s.expectExact(leave).resolve(Tell, done);
      assert.deepStrictEqual(s.model.step, Step.Wallets());
    }),
  );
});

it("a wallet that says no name is called by its id", () => {
  assert.strictEqual(nameOf({ id: "com.example", name: "" }), "com.example");
  assert.strictEqual(nameOf({ id: "com.example", name: " \n" }), "com.example");
  assert.strictEqual(nameOf({ id: "com.example", name: "Example" }), "Example");
  // connected, and gone from the list since another one announced itself
  assert.strictEqual(nameOf(walletOf([], "injected")), "Browser wallet");
  assert.strictEqual(nameOf(walletOf([], "com.example")), "com.example");
});

it("a name of any length leaves the screen of its wallet its button", () => {
  const long = nameOf({ id: "io.long", name: "🦊".repeat(100_000) });
  assert.strictEqual(long, `${"🦊".repeat(63)}…`);
  assert.strictEqual(nameOf({ id: "io.long".repeat(100), name: " " }).length, 64);
  assert.strictEqual(nameOf({ id: "io.long", name: "a".repeat(64) }), "a".repeat(64));
});

describe("a press on a wallet", () => {
  it.effect("asks an extension, whose screen comes if it does not answer at once", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(press("one"))
        .expectExact(Pick.make({ wallet: "one" }))
        .resolve(Pick, done);
      assert.deepStrictEqual([s.model.step, s.model.pressed], [Step.Wallets(), "one"]);
      assert.include(s.subscriptions, 'atOnce:"one"');
      s.send(says(asked("one")))
        .send(Message.PassedAtOnce())
        .resolve(Focus, focused);
      assert.deepStrictEqual([s.model.step, s.model.pressed], [Step.Wallet({ id: "one" }), null]);
      assert.notInclude(s.subscriptions, 'atOnce:"one"');
    }),
  );

  it.effect("is still one when something else changes before the wallet is asked", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(press("one")).keepPending(Pick);
      s.send(says({ wallets: [extension] }));
      assert.strictEqual(s.model.pressed, "one");
      s.resolve(Pick, done);
    }),
  );

  it.effect("shows nothing of an extension that knows the site", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(press("one")).resolve(Pick, done);
      s.send(says(asked("one")))
        .send(says({ connection: connected() }))
        .emitted(yes());
      assert.deepStrictEqual([s.model.step, s.model.pressed], [Step.Wallets(), null]);
    }),
  );

  it.effect("shows at once why an extension did not connect, or what it has to show", () =>
    Effect.gen(function* () {
      for (const state of [failed("one"), asked("one", { shows: refusedWindow })]) {
        const s = yield* inPage();
        s.send(press("one"))
          .resolve(Pick, done)
          .send(says(asked("one")));
        s.send(says(state)).resolve(Focus, focused);
        assert.deepStrictEqual(s.model.step, Step.Wallet({ id: "one" }));
      }
    }),
  );

  it.effect("shows the screen of a phone, of a passkey and of a code at once", () =>
    Effect.gen(function* () {
      for (const { id } of [phone, passkey, any]) {
        const s = yield* inPage();
        s.send(press(id)).resolve(Pick, done).resolve(Focus, focused);
        assert.deepStrictEqual([s.model.step, s.model.pressed], [Step.Wallet({ id }), null]);
      }
    }),
  );

  it.effect("asks once, however often it is pressed", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(press("one")).resolve(Pick, done);
      // the service did not say yet that it is asked
      s.send(press("one")).expectNone();
      s.send(says(asked("one")))
        .send(press("one"))
        .expectNone();
      s.send(Message.PassedAtOnce()).resolve(Focus, focused);
      // back to the list, and on it again: its screen comes, and nothing is asked
      s.send(Message.ClickedBack()).resolve(Focus, focused);
      s.send(press("one")).expectExact(Focus).resolve(Focus, focused);
      assert.deepStrictEqual(s.model.step, Step.Wallet({ id: "one" }));
    }),
  );

  it.effect("goes to another wallet while one is asked", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(press("one"))
        .resolve(Pick, done)
        .send(says(asked("one")));
      s.send(press("two"))
        .expectExact(Pick.make({ wallet: "two" }))
        .resolve(Pick, done);
      assert.strictEqual(s.model.pressed, "two");
      // the first is given up for the second: that is no answer of the second
      s.send(says(asked("two")));
      assert.strictEqual(s.model.pressed, "two");
      s.send(Message.PassedAtOnce()).resolve(Focus, focused);
      assert.deepStrictEqual(s.model.step, Step.Wallet({ id: "two" }));
    }),
  );

  it.effect("is over at once for the wallet that is connected", () =>
    Effect.gen(function* () {
      const s = yield* inPage({ connection: connected() });
      s.send(press("one")).expectNone().emitted(yes());
    }),
  );

  it.effect("shows no screen of a wallet that was not asked in the end", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      // it was gone from the page by then
      s.send(press("one")).resolve(Pick, done).send(Message.PassedAtOnce()).expectNone();
      assert.deepStrictEqual([s.model.step, s.model.pressed], [Step.Wallets(), null]);
    }),
  );
});

/** The list on the screen of a wallet that is asked. */
const onScreen = (id: string, start = inPage) =>
  Effect.map(start(asked(id)), (s) => {
    assert.deepStrictEqual(s.model.step, Step.Wallet({ id }));
    return s;
  });

describe("the screen of a wallet", () => {
  it.effect("goes back and gives nothing up", () =>
    Effect.gen(function* () {
      const s = yield* onScreen("phone");
      s.send(Message.ClickedBack()).expectExact(Focus).resolve(Focus, focused);
      assert.deepStrictEqual([s.model.step, s.model.isBack], [Step.Wallets(), true]);
    }),
  );

  it.effect("goes back to where it was opened from", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(Message.ClickedAllWallets()).resolve(Focus, focused);
      s.send(press("phone")).resolve(Pick, done).resolve(Focus, focused);
      s.send(Message.ClickedBack()).resolve(Focus, focused);
      assert.deepStrictEqual(s.model.step, Step.AllWallets());
      s.send(Message.ClickedBack()).resolve(Focus, focused);
      assert.deepStrictEqual(s.model.step, Step.Wallets());
    }),
  );

  it.effect("is over once the wallet says yes, and stays in a dialog that closes", () =>
    Effect.gen(function* () {
      const page = yield* onScreen("phone");
      page.send(says({ connection: connected("phone") })).emitted(yes("phone"));
      assert.deepStrictEqual(page.model.step, Step.Wallets());
      const dialog = yield* onScreen("phone", inDialog);
      dialog.send(says({ connection: connected("phone") })).emitted(yes("phone"));
      assert.deepStrictEqual(dialog.model.step, Step.Wallet({ id: "phone" }));
    }),
  );

  it.effect("stays as the wallet says no, and asks it again", () =>
    Effect.gen(function* () {
      const s = yield* onScreen("one");
      s.send(Message.PassedLong());
      s.send(says(failed("one"))).expectNone();
      assert.deepStrictEqual(s.model.step, Step.Wallet({ id: "one" }));
      s.send(Message.ClickedAgain())
        .expectExact(Pick.make({ wallet: "one" }), Focus)
        .resolve(Pick, done)
        .resolve(Focus, focused);
      assert.isFalse(s.model.isLong);
    }),
  );

  it.effect("opens the window that the browser refused, in a press", () =>
    Effect.gen(function* () {
      const s = yield* onScreen("key");
      s.send(says(asked("key", { shows: refusedWindow }))).expectNone();
      s.send(Message.ClickedOpenWallet())
        .expectExact(Tell.make({ what: "openWallet" }), Focus)
        .resolve(Tell, done)
        .resolve(Focus, focused);
    }),
  );

  it.effect("goes once the wallet is given up, by somebody else", () =>
    Effect.gen(function* () {
      const s = yield* onScreen("phone");
      s.send(says()).resolve(Focus, focused);
      assert.deepStrictEqual(s.model.step, Step.Wallets());
    }),
  );

  it.effect("has its hint once, some seconds after the wallet was asked", () =>
    Effect.gen(function* () {
      const s = yield* onScreen("one");
      assert.include(s.subscriptions, 'long:"one"');
      s.send(Message.PassedLong());
      assert.isTrue(s.model.isLong);
      assert.notInclude(s.subscriptions, 'long:"one"');
      // one that said no is not waited for
      s.send(says(failed("one"))).send(Message.ClickedAgain());
      s.resolve(Pick, done).resolve(Focus, focused);
      assert.notInclude(s.subscriptions, 'long:"one"');
      s.send(says(asked("one")));
      assert.include(s.subscriptions, 'long:"one"');
    }),
  );
});

describe("on a phone", () => {
  it.effect("the app opens by itself once, as its link comes", () =>
    Effect.gen(function* () {
      for (const shows of [code(true), app()]) {
        const s = yield* onScreen("phone");
        s.send(Message.ChangedDevice({ device: aPhone })).expectNone();
        s.send(says(asked("phone", { shows })))
          .expectExact(openApp)
          .resolve(Tell, done);
        // a wallet announces itself: the link is the same
        s.send(says({ ...asked("phone", { shows }), wallets: [extension] })).expectNone();
      }
    }),
  );

  it.effect("no app opens for what another wallet waits for", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(Message.ChangedDevice({ device: aPhone }));
      s.send(press("phone")).resolve(Pick, done).resolve(Focus, focused);
      s.send(says(asked("phone")));
      s.send(says({ ...asked("phone"), ...waits(2, "Sign", app(), "two") })).expectNone();
    }),
  );

  it.effect("no app opens with a code that has no link, or for somebody who went back", () =>
    Effect.gen(function* () {
      const s = yield* onScreen("phone");
      s.send(Message.ChangedDevice({ device: aPhone }));
      s.send(says(asked("phone", { shows: code() }))).expectNone();
      s.send(Message.ClickedBack()).resolve(Focus, focused);
      s.send(says(asked("phone", { shows: code(true) }))).expectNone();
    }),
  );

  it.effect("no app opens on a computer", () =>
    Effect.gen(function* () {
      const s = yield* onScreen("phone");
      s.send(says(asked("phone", { shows: code(true) }))).expectNone();
    }),
  );
});

describe("the link of a code", () => {
  it.effect("is said to be copied once it is, for a moment", () =>
    Effect.gen(function* () {
      const s = yield* inPage(asked("phone", { shows: code() }));
      s.send(Message.ClickedCopyLink()).expectExact(CopyCode.make());
      assert.isFalse(s.model.isCopied);
      s.resolve(CopyCode, true).expectExact(handOver).resolve(Tell, done);
      assert.isTrue(s.model.isCopied);
      assert.include(s.subscriptions, "copied");
      s.send(Message.PassedCopied());
      assert.isFalse(s.model.isCopied);
    }),
  );

  it.effect("is not said to be copied when the browser refused", () =>
    Effect.gen(function* () {
      const s = yield* inPage(asked("phone", { shows: code() }));
      s.send(Message.ClickedCopyLink()).resolve(CopyCode, false).expectNone();
      assert.isFalse(s.model.isCopied);
    }),
  );

  it.effect("is not there to copy before the code is", () =>
    Effect.gen(function* () {
      const s = yield* onScreen("phone");
      s.send(Message.ClickedCopyLink()).expectNone();
    }),
  );
});

describe("what the page says by itself", () => {
  it.effect("a wallet that shows up is the last, and moves nothing", () =>
    Effect.gen(function* () {
      const s = yield* inPage({ wallets: [phone, any] });
      s.send(says({ wallets: [extension, phone, any] }));
      assert.deepStrictEqual(s.model.order, ["phone", "wc", "one"]);
      // one that goes and comes back has its place
      s.send(says({ wallets: [extension, any] }));
      s.send(says({ wallets: [extension, phone, any] }));
      assert.deepStrictEqual(s.model.order, ["phone", "wc", "one"]);
    }),
  );

  it.effect("keeps the wallets where they are even when the app has no networks", () =>
    Effect.gen(function* () {
      const s = yield* inPage({ wallets: [phone], networks: [] });
      s.send(says({ wallets: [extension, phone], networks: [] }));
      assert.deepStrictEqual(s.model.order, ["phone", "one"]);
    }),
  );

  it.effect("an account that comes by itself is as one that was picked", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(says({ connection: connected("two") })).emitted(yes("two"));
    }),
  );

  it.effect("the wallet they want to leave does not close the list as it comes back", () =>
    Effect.gen(function* () {
      const s = yield* inPage({ connection: reconnecting() });
      s.send(says({ connection: connected() }));
      // another one is asked, and says no
      s.send(says(asked("two", { replaces: connected() })));
      s.send(says({ connection: connected(), ...failed("two") }));
      assert.deepStrictEqual(s.current.emitted, []);
      // and says yes
      s.send(says(asked("two", { replaces: connected() })));
      s.send(says({ connection: connected("two") })).emitted(yes("two"));
    }),
  );

  it.effect("another network of the connected wallet is no answer", () =>
    Effect.gen(function* () {
      const s = yield* inPage({ connection: connected() });
      s.send(says({ connection: connected("one", { chainId: 8453 }) }));
      assert.deepStrictEqual(s.current.emitted, []);
    }),
  );
});

describe("the other screens", () => {
  it.effect("all wallets: the rest is loaded, unless it is there or on its way", () =>
    Effect.gen(function* () {
      for (const [more, isAsked] of [
        ["available", true],
        ["failed", true],
        ["loading", false],
        ["none", false],
      ] as const) {
        const s = yield* inPage({ more });
        s.send(Message.UpdatedSearch({ search: "me" }));
        s.send(Message.ClickedAllWallets());
        if (isAsked) s.expectHas(loadMore).resolve(Tell, done);
        s.expectExact(Focus).resolve(Focus, focused);
        assert.deepStrictEqual([s.model.step, s.model.search], [Step.AllWallets(), ""]);
        s.send(Message.ClickedLoadAgain()).expectExact(loadMore).resolve(Tell, done);
      }
    }),
  );

  it.effect("the arrow goes to the list, and from there to what was before it", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(Message.ClickedNoWallet()).resolve(Focus, focused);
      assert.deepStrictEqual([s.model.step, s.model.isBack], [Step.NoWallet(), false]);
      s.send(Message.ClickedBack()).resolve(Focus, focused);
      assert.deepStrictEqual([s.model.step, s.model.isBack], [Step.Wallets(), true]);
      s.send(Message.ClickedBack()).emitted(Events.RequestedBack());
      s.send(Message.ClickedClose()).emitted(Events.RequestedClose());
    }),
  );

  it.effect("a program that asks for the list gives it the focus", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(Message.RequestedFocus()).expectExact(Focus).resolve(Focus, focused);
    }),
  );
});
