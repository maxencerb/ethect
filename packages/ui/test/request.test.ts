/** When the page says that something waits in the wallet. */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Component } from "effect/ui";
import { Story } from "effect/ui/testing";
import { Tell } from "../src/internal/commands.ts";
import type { State, Waiting } from "../src/internal/data.ts";
import { opensHere } from "../src/internal/reading.ts";
import { WalletRequestMessage as Message } from "../src/internal/request/def.ts";
import { WalletRequest, WalletRequestEvents as Events } from "../src/WalletRequest.ts";
import { aPhone, app, asked, connected, known, waits } from "./states.ts";

const done = Component.noop;
const says = (state: Partial<State> = {}) =>
  Message.ChangedState({ state: known({ connection: connected(), ...state }) });
const made = Effect.map(Story.make(WalletRequest, {}), (s) => s.send(says()));
const openApp = Tell.make({ what: "openApp" });

const times = (s: { readonly subscriptions: ReadonlyArray<string> }) =>
  s.subscriptions.filter((key) => /^(late|long)/.test(key));

describe("a request", () => {
  it.effect("is late after a second, and long after four", () =>
    Effect.gen(function* () {
      const s = yield* made;
      assert.deepStrictEqual(times(s), []);
      s.send(says(waits(7)));
      assert.deepStrictEqual(times(s), ["late:7", "long:7"]);
      s.send(Message.PassedAtOnce({ id: 7 }));
      assert.deepStrictEqual([s.model.late, times(s)], [7, ["long:7"]]);
      s.send(Message.PassedLong({ id: 7 }));
      assert.deepStrictEqual([s.model.long, times(s)], [7, []]);
    }),
  );

  it.effect("starts the time again for the next one", () =>
    Effect.gen(function* () {
      const s = yield* made;
      s.send(says(waits(7))).send(Message.PassedAtOnce({ id: 7 }));
      s.send(says(waits(8)));
      assert.deepStrictEqual(times(s), ["late:8", "long:8"]);
      assert.notStrictEqual(s.model.late, 8);
    }),
  );

  it.effect("that waited before is said at once", () =>
    Effect.gen(function* () {
      const s = yield* Story.make(WalletRequest, {});
      s.send(says(waits(7)));
      assert.deepStrictEqual([s.model.late, times(s)], [7, ["long:7"]]);
    }),
  );

  it("that a press opens is a window here, or an app of this phone", () => {
    const [window, link] = [{ shows: { _tag: "Window" as const } }, { shows: app() }];
    const opens = (one: Pick<Waiting, "shows">, system: "ios" | "android" | "other") =>
      opensHere({ id: 1, wallet: "one", for: "Sign", ...one }, system);
    assert.deepStrictEqual([opens(window, "other"), opens(window, "ios")], [true, true]);
    assert.deepStrictEqual([opens(link, "ios"), opens(link, "android")], [true, true]);
    assert.isFalse(opens(link, "other"), "the app is on another device");
    assert.isFalse(opens({ shows: null }, "ios"));
  });

  it.effect("to connect is for the list to say", () =>
    Effect.gen(function* () {
      const s = yield* made;
      s.send(Message.ChangedDevice({ device: aPhone }));
      s.send(says(asked("one", { shows: app() }))).expectNone();
      assert.deepStrictEqual(times(s), []);
    }),
  );

  it.effect("that they close is closed for the whole page", () =>
    Effect.gen(function* () {
      const s = yield* made;
      s.send(says(waits(7)))
        .send(Message.ClickedClose())
        .emitted(Events.Closed())
        .expectExact(Tell.make({ what: "dismiss" }))
        .resolve(Tell, done);
      // answered as they press the cross
      s.send(says()).send(Message.ClickedClose()).expectNone();
      assert.deepStrictEqual(s.current.emitted, []);
    }),
  );
});

describe("on a phone", () => {
  it.effect("the app opens by itself once for each request", () =>
    Effect.gen(function* () {
      const s = yield* made;
      s.send(Message.ChangedDevice({ device: aPhone }));
      s.send(says(waits(7, "Send", app()))).expectExact(openApp);
      s.resolve(Tell, done);
      s.send(says({ ...waits(7, "Send", app()), wallets: [] })).expectNone();
      s.send(says(waits(8, "Sign", app()))).expectExact(openApp);
      s.resolve(Tell, done);
    }),
  );

  it.effect("no app opens for a computer that waits for a phone", () =>
    Effect.gen(function* () {
      const s = yield* made;
      s.send(says(waits(7, "Send", app()))).expectNone();
    }),
  );
});

it.effect("a press opens the window that the browser refused", () =>
  Effect.gen(function* () {
    const s = yield* made;
    s.send(Message.ClickedOpenWindow())
      .expectExact(Tell.make({ what: "openWindow" }))
      .resolve(Tell, done);
  }),
);
