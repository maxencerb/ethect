/** What the panel of the networks does with a press, and with what the wallet says. */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { HtmlCommand } from "effect/ui/html";
import { Story } from "effect/ui/testing";
import { Move, Tell } from "../src/internal/commands.ts";
import type { MovingFailure, State } from "../src/internal/data.ts";
import { WalletNetworksMessage as Message } from "../src/headless/networks.def.ts";
import { WalletNetworks, WalletNetworksEvents as Events } from "../src/headless/WalletNetworks.ts";
import { aPhone, app, connected, disconnected, known, reconnecting, waits } from "./states.ts";

const { Focus } = HtmlCommand;
const focused = { found: true };
const done = Component.noop;
const base = 8453;
const says = (state: Partial<State> = {}) =>
  Message.ChangedState({ state: known({ connection: connected(), ...state }) });
const moving = (reason?: MovingFailure["reason"]) => ({
  moving: { chainId: base, failure: reason === undefined ? null : { reason } },
});
const onBase = { connection: connected("one", { chainId: base }) };
const settle = Tell.make({ what: "settle" });

const inPage = (state: Partial<State> = {}) =>
  Effect.map(Story.make(WalletNetworks, {}), (s) => s.send(says(state)));
const inDialog = (state: Partial<State> = {}) =>
  Effect.map(Story.make(WalletNetworks, { inDialog: true }), (s) =>
    s.send(says(state)).resolve(Focus, focused),
  );
/** The person picked a network, and the wallet asks them. */
const picked = (start = inPage) =>
  Effect.map(start(), (s) =>
    s
      .send(Message.ClickedNetwork({ chainId: base }))
      .resolve(Move, done)
      .resolve(Focus, focused)
      .send(says({ ...moving(), ...waits(1, "Switch") })),
  );

describe("as the panel opens", () => {
  it.effect("it is on the network that the wallet is asked to go to", () =>
    Effect.gen(function* () {
      const s = yield* inPage(moving());
      s.expectNone();
      assert.strictEqual(s.model.picked, base);
    }),
  );

  it.effect("a failure that nobody saw is over", () =>
    Effect.gen(function* () {
      const s = yield* inPage(moving("refused"));
      s.expectExact(settle).resolve(Tell, done);
      assert.isNull(s.model.picked);
    }),
  );
});

describe("a press on a network", () => {
  it.effect("asks the wallet, and is over once the wallet is there", () =>
    Effect.gen(function* () {
      const s = yield* inPage();
      s.send(Message.ClickedNetwork({ chainId: base }))
        .expectExact(Move.make({ chainId: base }), Focus)
        .resolve(Move, done)
        .resolve(Focus, focused);
      assert.strictEqual(s.model.picked, base);
      s.send(says({ ...moving(), ...waits(1, "Switch") })).expectNone();
      s.send(says(onBase)).emitted(Events.Switched({ chainId: base }));
      assert.isNull(s.model.picked);
      // it is said once
      s.send(says({ ...onBase, ...waits(2) }));
      assert.deepStrictEqual(s.current.emitted, []);
    }),
  );

  it.effect("is over at once for the one the wallet is on", () =>
    Effect.gen(function* () {
      const s = yield* inPage(onBase);
      s.send(Message.ClickedNetwork({ chainId: base }))
        .expectNone()
        .emitted(Events.Switched({ chainId: base }));
    }),
  );

  it.effect("asks nobody when nobody is connected", () =>
    Effect.gen(function* () {
      const s = yield* inPage({ connection: disconnected() });
      s.send(Message.ClickedNetwork({ chainId: base })).expectNone();
      assert.isNull(s.model.picked);
    }),
  );

  it.effect("asks a wallet that is not confirmed yet", () =>
    Effect.gen(function* () {
      const s = yield* inPage({ connection: reconnecting() });
      s.send(Message.ClickedNetwork({ chainId: base }))
        .expectHas(Move.make({ chainId: base }))
        .resolve(Move, done)
        .resolve(Focus, focused);
      // it comes back on the network it was on
      s.send(says(moving())).expectNone();
      assert.strictEqual(s.model.picked, base);
    }),
  );
});

describe("the screen of a network", () => {
  it.effect("keeps what it shows in a dialog that closes", () =>
    Effect.gen(function* () {
      const s = yield* picked(inDialog);
      s.send(says(onBase)).emitted(Events.Switched({ chainId: base }));
      s.send(says({ ...onBase, ...waits(2) }));
      assert.deepStrictEqual(s.current.emitted, []);
      assert.strictEqual(s.model.picked, base);
      const left = yield* picked(inDialog);
      left.send(says({ connection: disconnected() })).expectNone();
      assert.strictEqual(left.model.picked, base);
    }),
  );

  it.effect("stays as the wallet says no, and asks it again", () =>
    Effect.gen(function* () {
      const s = yield* picked();
      s.send(says(moving("refused"))).expectNone();
      assert.strictEqual(s.model.picked, base);
      s.send(Message.ClickedAgain())
        .expectExact(Move.make({ chainId: base }), Focus)
        .resolve(Move, done)
        .resolve(Focus, focused);
    }),
  );

  it.effect("goes back, and forgets why the wallet did not go", () =>
    Effect.gen(function* () {
      const s = yield* picked();
      s.send(Message.ClickedBack())
        .expectExact(settle, Focus)
        .resolve(Tell, done)
        .resolve(Focus, focused);
      assert.deepStrictEqual([s.model.picked, s.model.isBack], [null, true]);
      s.send(Message.ClickedBack()).emitted(Events.RequestedBack());
      s.send(Message.ClickedClose()).emitted(Events.RequestedClose());
      // the wallet goes there later on: the person has left that screen
      s.send(says(onBase));
      assert.deepStrictEqual(s.current.emitted, []);
    }),
  );

  it.effect("goes when nobody waits for the wallet any more", () =>
    Effect.gen(function* () {
      const s = yield* picked();
      s.send(says()).expectExact(Focus).resolve(Focus, focused);
      assert.isNull(s.model.picked);
    }),
  );

  it.effect("is not over because the wallet went elsewhere", () =>
    Effect.gen(function* () {
      const s = yield* picked();
      s.send(says({ ...moving(), connection: connected("one", { chainId: 10 }) })).expectNone();
      assert.deepStrictEqual(s.current.emitted, []);
      assert.strictEqual(s.model.picked, base);
    }),
  );
});

describe("on a phone", () => {
  it.effect("the app opens by itself once, as its link comes", () =>
    Effect.gen(function* () {
      const s = yield* picked();
      s.send(Message.ChangedDevice({ device: aPhone })).expectNone();
      s.send(says({ ...moving(), ...waits(1, "Switch", app()) }))
        .expectExact(Tell.make({ what: "openApp" }))
        .resolve(Tell, done);
      s.send(says({ ...moving("pending"), ...waits(1, "Switch", app()) })).expectNone();
    }),
  );

  it.effect("no app opens of another wallet, which the app asks to connect meanwhile", () =>
    Effect.gen(function* () {
      const s = yield* picked();
      s.send(Message.ChangedDevice({ device: aPhone }));
      s.send(says({ ...moving(), ...waits(2, "Connect", app(), "two") })).expectNone();
    }),
  );

  it.effect("no app opens for the list of the networks, or on a computer", () =>
    Effect.gen(function* () {
      const computer = yield* picked();
      computer.send(says({ ...moving(), ...waits(1, "Switch", app()) })).expectNone();
      const list = yield* inPage();
      list.send(Message.ChangedDevice({ device: aPhone }));
      list.send(says(waits(1, "Send", app()))).expectNone();
    }),
  );
});

it.effect("a press opens the window that the browser refused", () =>
  Effect.gen(function* () {
    const s = yield* picked();
    s.send(Message.ClickedOpenWallet())
      .expectExact(Tell.make({ what: "openWallet" }), Focus)
      .resolve(Tell, done)
      .resolve(Focus, focused);
  }),
);
