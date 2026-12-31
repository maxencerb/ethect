/** What the panel of the account does. */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { Story } from "effect/ui/testing";
import { WalletAccountMessage as Message } from "../src/headless/account.def.ts";
import { Copy, Tell } from "../src/internal/commands.ts";
import type { State } from "../src/internal/data.ts";
import { WalletAccount, WalletAccountEvents as Events } from "../src/headless/WalletAccount.ts";
import { alice, bob } from "./app.ts";
import { connected, disconnected, known, reconnecting } from "./states.ts";

const { Focus } = HtmlCommand;
type Panel = Effect.Success<ReturnType<typeof Story.make<typeof WalletAccount>>>;

const says = (connection: State["connection"]) =>
  Message.ChangedState({ state: known({ connection }) });
/** What it reads now, and of whom. */
const reads = ({ queryInfo }: Panel) =>
  Object.fromEntries(
    queryInfo.flatMap(({ args, name }) => (args === undefined ? [] : [[name, args]])),
  );
/** There is an account, and what is read of it has come. */
const has = (s: Panel, connection: State["connection"]) => {
  const asked = reads(s.send(says(connection)));
  if ("balance" in asked) s.loaded("balance", 1n);
  if ("capabilities" in asked) s.loaded("capabilities", []);
  return s;
};
const inPage = Effect.map(Story.make(WalletAccount, {}), (s) => has(s, connected()));
/** Its title takes the focus with the account: there is none to take it before. */
const inDialog = Effect.map(Story.make(WalletAccount, { inDialog: true }), (s) =>
  has(s.expectNone(), connected()).resolve(Focus, { found: true }),
);

describe("the address", () => {
  it.effect("is copied whole, and said to be for a moment", () =>
    Effect.gen(function* () {
      const s = yield* inPage;
      s.send(Message.ClickedCopyAddress());
      assert.deepStrictEqual(
        s.pending.map(({ command }) => command.args),
        [{ text: alice }],
      );
      s.resolve(Copy, true);
      assert.isTrue(s.model.isCopied);
      assert.include(s.subscriptions, "copied");
      s.send(Message.PassedCopied());
      assert.isFalse(s.model.isCopied);
      s.send(Message.ClickedCopyAddress()).resolve(Copy, false);
      assert.isFalse(s.model.isCopied);
    }),
  );

  it.effect("of another account is not said to be copied", () =>
    Effect.gen(function* () {
      const s = yield* inPage;
      s.send(Message.ClickedCopyAddress()).resolve(Copy, true);
      has(s, connected("one", { chainId: 8453 }));
      assert.isTrue(s.model.isCopied);
      has(s, connected("one", { accounts: [bob, alice] }));
      assert.isFalse(s.model.isCopied);
    }),
  );
});

describe("an account of the last visit", () => {
  it.effect("is shown while its wallet is asked, and its address is copied once it said yes", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(WalletAccount, {});
      const isCopied = (connection: State["connection"]) => {
        has(s, connection).send(Message.ClickedCopyAddress());
        const all = s.pending.map(({ command }) => command.args);
        if (all.length > 0) s.resolve(Copy, true);
        return all.length > 0;
      };
      assert.isFalse(isCopied(reconnecting()));
      assert.isFalse(isCopied({ _tag: "Connecting", wallet: "two", replaces: reconnecting() }));
      assert.isTrue(isCopied({ _tag: "Connecting", wallet: "two", replaces: connected() }));
      assert.isTrue(isCopied(connected()));
    }),
  );
});

describe("an account that leaves", () => {
  it.effect("is gone from a page at once, and from a dialog as it closes", () =>
    Effect.gen(function* () {
      const page = yield* inPage;
      const shown = reads(page);
      page.send(says(disconnected())).emitted(Events.Disconnected());
      assert.isNull(page.model.left);
      assert.deepStrictEqual(reads(page), {});
      const dialog = yield* inDialog;
      dialog.send(says(disconnected())).emitted(Events.Disconnected());
      assert.deepStrictEqual(dialog.model.left?.connection, connected());
      assert.deepStrictEqual(reads(dialog), shown, "with its balance");
      assert.include(dialog.subscriptions, "left");
      // said once
      dialog.send(says(disconnected("one")));
      assert.deepStrictEqual(dialog.current.emitted, []);
      dialog.send(Message.PassedLeft());
      assert.isNull(dialog.model.left);
      assert.deepStrictEqual(reads(dialog), {});
      assert.notInclude(dialog.subscriptions, "left");
    }),
  );

  it.effect("and is back is there again", () =>
    Effect.gen(function* () {
      const s = yield* inDialog;
      s.send(says(disconnected())).emitted(Events.Disconnected());
      has(s, connected("two"));
      assert.isNull(s.model.left);
    }),
  );

  it.effect("before the panel came closes it too", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(WalletAccount, {});
      s.send(says(disconnected())).emitted(Events.Disconnected());
    }),
  );

  it.effect("is asked for by the button, and said once it is so", () =>
    Effect.gen(function* () {
      const s = yield* inPage;
      s.send(Message.ClickedDisconnect())
        .expectExact(Tell.make({ what: "disconnect" }))
        .resolve(Tell, Component.noop);
      assert.deepStrictEqual(s.current.emitted, []);
    }),
  );
});

it.effect(
  "the balance is read for an account on a network of the app, and so is what the wallet can do",
  () =>
    Effect.gen(function* () {
      const account = { address: alice, chainId: 1 };
      const s = yield* inPage;
      assert.deepStrictEqual(reads(s), {
        balance: account,
        capabilities: { wallet: "one", ...account },
      });
      has(s, connected("one", { chainId: 137 }));
      assert.deepStrictEqual(reads(s), {});
      // the wallet of the last visit is not back yet, to be asked
      has(s, reconnecting());
      assert.deepStrictEqual(reads(s), { balance: account });
    }),
);

it.effect("the rest is for who draws the panel", () =>
  Effect.gen(function* () {
    const s = yield* inPage;
    s.send(Message.ClickedNetwork()).emitted(Events.RequestedNetworks());
    s.send(Message.ClickedSwitchWallet()).emitted(Events.RequestedWallets());
    s.send(Message.ClickedClose()).emitted(Events.RequestedClose());
    s.send(Message.ClickedBack()).emitted(Events.RequestedBack());
  }),
);
