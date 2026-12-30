/** What the button opens and closes, and what it tells the page. */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { Story } from "effect/ui/testing";
import { WalletButtonMessage as Message } from "../src/headless/button.def.ts";
import { Pick, Tell } from "../src/internal/commands.ts";
import type { Panel, State } from "../src/internal/data.ts";
import { heldOf } from "../src/internal/reading.ts";
import { en } from "../src/locales.ts";
import { WalletButton, WalletButtonEvents as Events } from "../src/headless/WalletButton.ts";
import { alice, bob } from "./app.ts";
import {
  aPhone,
  app,
  asked,
  connected,
  disconnected,
  extension,
  failed,
  known,
  reconnecting,
  refusedWindow,
  waits,
} from "./states.ts";

const done = Component.noop;
const says = (state: Partial<State> = {}) => Message.ChangedState({ state: known(state) });
const yes = (wallet = "one", accounts = [alice] as const, chainId = 1) =>
  Events.Connected({ wallet, accounts, chainId });
const leave = Tell.make({ what: "leave" });
const settle = Tell.make({ what: "settle" });

type Props = Parameters<typeof Story.make<typeof WalletButton>>[1];
/** The button of a page where nobody is connected. */
const button = (props: Props = {}) =>
  Effect.map(Story.make(WalletButton, props), (s) => s.send(says()));
/** The button of a page that opens as it was left: with an account that is not confirmed. */
const back = Effect.map(Story.make(WalletButton, { initial: reconnecting() }), (s) =>
  s.send(says({ connection: reconnecting() })),
);
/** The same, once an account is there. */
const withAccount = (props: Props = {}) =>
  Effect.map(button(props), (s) => s.send(says({ connection: connected() })).emitted(yes()));

describe("the panel that is open", () => {
  it.effect("is the list they asked for with an account, whatever that wallet does", () =>
    Effect.gen(function* () {
      const s = yield* withAccount();
      s.send(Message.RequestedOpen({ panel: "wallets" }));
      s.send(says({ connection: connected("one", { chainId: 8453 }) })).emitted(
        Events.SwitchedNetwork({ chainId: 8453 }),
      );
      assert.strictEqual(s.model.panel, "wallets");
    }),
  );

  it.effect("keeps its way back when the one before it is gone from the screen late", () =>
    Effect.gen(function* () {
      const s = yield* withAccount();
      s.send(Message.ClickedButton()).send(Message.RequestedClose());
      s.send(Message.ClickedButton()).send(Message.RequestedPanel({ panel: "networks" }));
      s.send(Message.SettledPanel());
      assert.deepStrictEqual([s.model.panel, s.model.from], ["networks", "account"]);
    }),
  );
});

describe("what the page is told", () => {
  it.effect("an account, once: as they connect, change it, and leave", () =>
    Effect.gen(function* () {
      const s = yield* button();
      s.send(says(asked("one"))).expectNone();
      s.send(says({ connection: connected() })).emitted(yes());
      assert.strictEqual(s.model.status, "Connected with One");
      s.send(says({ connection: connected(), ...waits(1) }));
      s.send(says({ connection: connected("one", { accounts: [alice, bob] }) })).emitted(
        Events.Connected({ wallet: "one", accounts: [alice, bob], chainId: 1 }),
      );
      s.send(says({ connection: connected("one", { accounts: [bob, alice] }) })).emitted(
        Events.Connected({ wallet: "one", accounts: [bob, alice], chainId: 1 }),
      );
      s.send(says({ connection: connected("two", { accounts: [bob, alice] }) })).emitted(
        Events.Connected({ wallet: "two", accounts: [bob, alice], chainId: 1 }),
      );
      assert.strictEqual(s.model.status, "Connected with Two");
      s.send(says({ connection: disconnected("two") })).emitted(Events.Disconnected());
      assert.strictEqual(s.model.status, "Disconnected");
      s.send(says({ connection: disconnected() }));
      assert.deepStrictEqual(s.current.emitted, []);
    }),
  );

  it.effect("another network, whoever changed it", () =>
    Effect.gen(function* () {
      const s = yield* withAccount();
      s.send(says({ connection: connected("one", { chainId: 8453 }) })).emitted(
        Events.SwitchedNetwork({ chainId: 8453 }),
      );
      assert.strictEqual(s.model.status, "Now on Base");
    }),
  );

  it.effect("the wallet of the last visit, once it is back, and nothing is said aloud", () =>
    Effect.gen(function* () {
      const s = yield* back;
      assert.deepStrictEqual(s.current.emitted, []);
      s.send(says({ connection: connected() })).emitted(yes());
      assert.strictEqual(s.model.status, "");
      // it leaves and comes back: what was said last is not so any more
      s.send(says({ connection: disconnected("one") })).emitted(Events.Disconnected());
      s.send(says({ connection: reconnecting() })).send(says({ connection: connected() }));
      s.emitted(yes());
      assert.strictEqual(s.model.status, "");
    }),
  );

  it.effect("nothing of an account that stays while another wallet is asked", () =>
    Effect.gen(function* () {
      const s = yield* withAccount();
      s.send(says(asked("two", { replaces: connected() })));
      s.send(says({ connection: connected(), ...failed("two") }));
      assert.deepStrictEqual(s.current.emitted, []);
    }),
  );

  it.effect("that the account of its HTML is not there", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(WalletButton, { initial: reconnecting() });
      s.send(says()).emitted(Events.Disconnected());
    }),
  );

  it.effect("in the words of its language", () =>
    Effect.gen(function* () {
      const s = yield* withAccount({
        language: { ...en, "status.connected": "Vous utilisez {wallet}" },
      });
      assert.strictEqual(s.model.status, "Vous utilisez One");
    }),
  );
});

describe("a press on the button", () => {
  it.effect("opens the list, or the account when there is one", () =>
    Effect.gen(function* () {
      const s = yield* button();
      s.send(Message.ClickedButton()).expectNone();
      assert.deepStrictEqual([s.model.panel, s.model.from, s.model.opened], ["wallets", null, 1]);
      const asksAnother = yield* withAccount();
      asksAnother.send(says(asked("two", { replaces: connected() })));
      for (const there of [yield* withAccount(), yield* back, asksAnother]) {
        there.send(Message.ClickedButton()).expectNone();
        assert.strictEqual(there.model.panel, "account");
      }
    }),
  );

  it.effect("a second one changes nothing", () =>
    Effect.gen(function* () {
      const s = yield* button();
      s.send(Message.ClickedButton()).send(Message.ClickedButton()).expectNone();
      assert.deepStrictEqual([s.model.panel, s.model.opened], ["wallets", 1]);
      const there = yield* withAccount();
      there.send(Message.ClickedNetwork()).send(Message.ClickedButton()).expectNone();
      there.send(Message.ClickedNetwork()).expectNone();
      assert.deepStrictEqual([there.model.panel, there.model.opened], ["networks", 1]);
    }),
  );

  it.effect("asks the wallet that the page runs inside, once", () =>
    Effect.gen(function* () {
      const host = Object.assign({}, extension, { host: true });
      const s = yield* button();
      s.send(says({ wallets: [host] }));
      s.send(Message.ClickedButton())
        .expectExact(Pick.make({ wallet: "one" }))
        .resolve(Pick, done);
      assert.isNull(s.model.panel);
      s.send(says({ wallets: [host], ...asked("one") }));
      s.send(Message.ClickedButton()).expectNone();
      assert.isNull(s.model.panel);
    }),
  );
});

describe("what waits in the wallet", () => {
  const one = { connection: connected(), ...waits(7) };

  it.effect("is said again by a press, once they closed what said it", () =>
    Effect.gen(function* () {
      const s = yield* withAccount();
      s.send(says({ ...one, quiet: 7 })).send(Message.ClickedButton());
      s.expectExact(Tell.make({ what: "remind" })).resolve(Tell, done);
      assert.isNull(s.model.panel);
      // it is there: the next press is for the account
      s.send(says(one)).send(Message.ClickedButton()).expectNone();
      assert.strictEqual(s.model.panel, "account");
    }),
  );

  it.effect("opens its window, or its app on this phone: nothing else on the page may do it", () =>
    Effect.gen(function* () {
      const press = (state: Partial<State>, device?: typeof aPhone) =>
        Effect.map(withAccount(), (s) => {
          if (device !== undefined) s.send(Message.ChangedDevice({ device }));
          return s.send(says({ connection: connected(), ...state })).send(Message.ClickedButton());
        });
      const openWallet = Tell.make({ what: "openWallet" });
      const window = yield* press(waits(7, "Send", refusedWindow));
      window.expectExact(openWallet).resolve(Tell, done);
      assert.isNull(window.model.panel);
      const link = yield* press(waits(7, "Send", app()), aPhone);
      link.expectExact(openWallet).resolve(Tell, done);
      const elsewhere = yield* press(waits(7, "Send", app()));
      assert.strictEqual(elsewhere.expectNone().model.panel, "account");
    }),
  );
});

describe("the panels", () => {
  const panels = (s: { readonly model: { panel: unknown; before: unknown; from: unknown } }) => [
    s.model.panel,
    s.model.before,
    s.model.from,
  ];

  it.effect("the account opens the networks and the list, with a way back", () =>
    Effect.gen(function* () {
      const s = yield* withAccount();
      s.send(Message.ClickedButton());
      s.send(Message.RequestedPanel({ panel: "networks" })).expectNone();
      assert.deepStrictEqual(panels(s), ["networks", "account", "account"]);
      s.send(Message.RequestedBack()).expectExact(settle).resolve(Tell, done);
      assert.deepStrictEqual(panels(s), ["account", "networks", null]);
      s.send(Message.RequestedPanel({ panel: "wallets" })).expectNone();
      assert.deepStrictEqual(panels(s), ["wallets", "account", "account"]);
      s.send(Message.RequestedBack()).expectExact(leave).resolve(Tell, done);
      assert.deepStrictEqual(panels(s), ["account", "wallets", null]);
      // each of them starts anew
      assert.strictEqual(s.model.opened, 5);
    }),
  );

  it.effect("one that closes is drawn as it was until it is gone", () =>
    Effect.gen(function* () {
      const s = yield* withAccount();
      s.send(Message.ClickedButton()).send(Message.RequestedPanel({ panel: "networks" }));
      s.send(Message.RequestedClose()).expectExact(settle).resolve(Tell, done);
      assert.deepStrictEqual([...panels(s), s.model.opened], [null, "networks", "account", 2]);
      s.send(Message.RequestedClose()).expectNone();
      s.send(Message.SettledPanel());
      assert.deepStrictEqual(panels(s), [null, null, null]);
    }),
  );

  it.effect("one that opens as another one goes away is not taken for it", () =>
    Effect.gen(function* () {
      const s = yield* button();
      s.send(Message.ClickedButton()).send(Message.RequestedClose()).resolve(Tell, done);
      s.send(Message.ClickedButton());
      assert.deepStrictEqual([...panels(s), s.model.opened], ["wallets", null, null, 2]);
      s.send(Message.SettledPanel());
      assert.strictEqual(s.model.panel, "wallets");
    }),
  );

  it.effect("closing the list gives up what the service gives up, once", () =>
    Effect.gen(function* () {
      const s = yield* button();
      s.send(Message.ClickedButton()).send(Message.RequestedClose());
      s.expectExact(leave).resolve(Tell, done);
      s.send(Message.RequestedClose()).expectNone();
    }),
  );

  it.effect("a program opens any of them, in place of the one that is there", () =>
    Effect.gen(function* () {
      const s = yield* withAccount();
      s.send(Message.RequestedOpen({ panel: "wallets" })).expectNone();
      s.send(Message.RequestedOpen({ panel: "wallets" })).expectNone();
      assert.strictEqual(s.model.opened, 1);
      s.send(Message.RequestedOpen({ panel: "account" }))
        .expectExact(leave)
        .resolve(Tell, done);
      assert.deepStrictEqual(panels(s), ["account", "wallets", null]);
    }),
  );

  it.effect("those of the account close with it", () =>
    Effect.gen(function* () {
      for (const panel of ["account", "networks"] as const) {
        const s = yield* withAccount();
        s.send(Message.RequestedOpen({ panel }));
        s.send(says()).emitted(Events.Disconnected());
        if (panel === "networks") s.expectExact(settle).resolve(Tell, done);
        s.expectNone();
        assert.isNull(s.model.panel);
      }
    }),
  );

  it.effect("the list closes for an account that comes by itself, once it is confirmed", () =>
    Effect.gen(function* () {
      const s = yield* button();
      s.send(Message.ClickedButton()).send(says({ connection: reconnecting() }));
      assert.strictEqual(s.model.panel, "wallets");
      s.send(says({ connection: connected() })).emitted(yes());
      s.expectExact(leave).resolve(Tell, done);
      assert.isNull(s.model.panel);
    }),
  );

  it.effect("the list stays for who wants another wallet, and has no way back once it left", () =>
    Effect.gen(function* () {
      const s = yield* back;
      s.send(Message.ClickedButton());
      s.send(Message.RequestedPanel({ panel: "wallets" }));
      s.send(says({ connection: connected() })).emitted(yes());
      assert.deepStrictEqual(panels(s), ["wallets", "account", "account"]);
      s.send(says()).emitted(Events.Disconnected());
      assert.deepStrictEqual(panels(s), ["wallets", null, null]);
    }),
  );
});

it.effect("the balance is read while the button shows it", () =>
  Effect.gen(function* () {
    const reads = ({ queryInfo }: Effect.Success<typeof back>) => queryInfo.map(({ args }) => args);
    assert.deepStrictEqual(reads(yield* withAccount()), [undefined]);
    const s = yield* withAccount({ balance: true });
    assert.deepStrictEqual(reads(s.loaded("balance", 1n)), [{ address: alice, chainId: 1 }]);
    assert.deepStrictEqual(reads(yield* button({ balance: true })), [undefined]);
  }),
);

describe("whatever happens, in any order", () => {
  /** A state for each thing that the service can say of an account and of a request. */
  const states: ReadonlyArray<Partial<State>> = [
    { connection: disconnected("one") },
    asked("one"),
    { connection: reconnecting() },
    { connection: connected() },
    { connection: connected("one", { chainId: 8453 }) },
    asked("two", { replaces: connected() }),
    { connection: connected("two") },
    { connection: connected(), moving: { chainId: 8453, failure: null }, ...waits(7, "Switch") },
    { connection: connected(), ...waits(8) },
    { connection: connected(), ...waits(8), quiet: 8 },
  ];
  const all: ReadonlyArray<Panel> = ["wallets", "account", "networks"];

  it("no panel of an account is there without one, and each event is so", () => {
    const { states: seen } = Story.explore(
      WalletButton,
      {},
      {
        messages: [
          ...states.map(says),
          Message.ClickedButton(),
          Message.ClickedNetwork(),
          Message.RequestedClose(),
          Message.RequestedBack(),
          Message.SettledPanel(),
          ...all.map((panel) => Message.RequestedPanel({ panel })),
        ],
        commands: [
          [Tell, { success: () => [done] }],
          [Pick, { success: () => [done] }],
        ],
        transition: ({ after, before, message }) => {
          const { from, panel, state } = after;
          const had = heldOf(before.state.connection);
          const has = heldOf(state.connection);
          // it closes as the account leaves, and the list has no arrow back to it
          if (message._tag === "ChangedState" && had !== undefined && has === undefined) {
            assert.include([null, "wallets"], panel);
            if (panel !== null) assert.isNull(from);
          }
          // nothing opens by itself
          if (message._tag === "ChangedState" && panel !== null) {
            assert.strictEqual(panel, before.panel);
          }
          // a panel that opens is a new one, and none starts anew while it is there
          assert.strictEqual(
            after.opened,
            before.opened + (panel !== null && panel !== before.panel ? 1 : 0),
          );
        },
        invariant: ({ emitted, model }) =>
          emitted.every((event) => {
            const held = heldOf(model.state.connection);
            switch (event._tag) {
              case "Connected":
                return held?._tag === "Connected" && held.wallet === event.wallet;
              case "Disconnected":
                return held === undefined;
              case "SwitchedNetwork":
                return held?._tag === "Connected" && held.chainId === event.chainId;
            }
          }),
        depth: 4,
      },
    );
    assert.isAbove(seen, 1_000);
  });
});
