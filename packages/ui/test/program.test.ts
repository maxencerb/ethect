// @vitest-environment happy-dom
/** What a program asks of the page: the connection, and the panels of its buttons. */
import { afterEach, assert, describe, it } from "@effect/vitest";
import { Cause, Effect, Exit, Fiber, Layer, Queue, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Connection, type Signer, Wallets } from "@ethect/core";
import * as WalletUi from "../src/WalletUi.ts";
import { alice, page, place, showing, state, turn, wallet } from "./app.ts";

afterEach(() => {
  document.body.replaceChildren();
});

const pick = (id: string) =>
  Effect.andThen(
    WalletUi.WalletUi.use((ui) => ui.pick(id)),
    turn,
  );

/** A program that waits for the connection. */
const waiting = Effect.gen(function* () {
  const fiber = yield* Effect.forkScoped(WalletUi.connect);
  yield* turn;
  return fiber;
});

/** What a program that waited was told: nothing yet, a wallet, or a refusal. */
const told = (fiber: Fiber.Fiber<Connection.Connected, Signer.Rejected>) => {
  const exit = fiber.pollUnsafe();
  if (exit === undefined) return "waits";
  if (Exit.isSuccess(exit)) return exit.value.wallet;
  return Cause.hasInterruptsOnly(exit.cause) ? "interrupted" : Cause.squash(exit.cause);
};
const isRefusal = (what: unknown) =>
  assert.strictEqual((what as Signer.Rejected)._tag, "SignerRejected");

describe("WalletUi.connect", () => {
  it.effect("is the connection there is, and opens nothing", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const button = yield* place();
      yield* pick("one");
      yield* one.yes;
      const { accounts, wallet } = yield* WalletUi.connect;
      assert.deepStrictEqual([wallet, accounts], ["one", [alice]]);
      assert.isNull(button.panel);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("opens the list, and waits for the wallet that is picked there", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const button = yield* place();
      const program = yield* waiting;
      assert.deepStrictEqual([button.panel, told(program)], ["wallets", "waits"]);
      yield* pick("one");
      assert.strictEqual(told(program), "waits");
      yield* one.yes;
      assert.strictEqual(told(program), "one");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is refused when the list is closed with nothing asked", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const button = yield* place();
      const program = yield* waiting;
      yield* button.close;
      isRefusal(told(program));
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("goes on waiting for a wallet that is asked when the list is closed", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const button = yield* place();
      const [first, second] = [yield* waiting, yield* waiting];
      yield* pick("one");
      yield* button.close;
      assert.deepStrictEqual([told(first), told(second)], ["waits", "waits"]);
      yield* one.yes;
      assert.deepStrictEqual([told(first), told(second)], ["one", "one"]);
      assert.isNull(button.panel, "nothing opens");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is refused when that wallet says no, and nothing opens", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const button = yield* place();
      const program = yield* waiting;
      yield* pick("one");
      yield* button.close;
      yield* one.no;
      isRefusal(told(program));
      assert.isNull(button.panel);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("goes on after a no in the list: they may pick another one", () => {
    const [one, two] = [wallet("one"), wallet("two")];
    return Effect.gen(function* () {
      yield* place();
      const program = yield* waiting;
      yield* pick("one");
      yield* one.no;
      assert.strictEqual(told(program), "waits");
      yield* pick("two");
      yield* two.yes;
      assert.strictEqual(told(program), "two");
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  });

  it.effect("is refused when the list is closed over a code: it is given up", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        const button = yield* place();
        const program = yield* waiting;
        yield* pick("phone");
        yield* phone.code();
        yield* button.close;
        isRefusal(told(program));
        assert.deepStrictEqual(phone.did, ["cancel"]);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  it.effect("closes the list it opened when it is interrupted", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const button = yield* place();
      const program = yield* waiting;
      yield* Fiber.interrupt(program);
      yield* turn;
      assert.isNull(button.panel);
      // a list that the person opened is theirs
      yield* button.open("wallets");
      const other = yield* waiting;
      yield* Fiber.interrupt(other);
      yield* turn;
      assert.strictEqual(button.panel, "wallets");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("leaves no list open on a page with no button, whenever it is interrupted", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      for (const steps of [0, 1, 2, 3, 5, 8]) {
        const program = yield* Effect.forkScoped(WalletUi.connect);
        for (let step = 0; step < steps; step++) yield* Effect.yieldNow;
        yield* Fiber.interrupt(program);
        yield* turn;
        assert.isNull(document.querySelector("[role=dialog]"), `after ${steps} steps`);
      }
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("leaves the list open for another program that waits", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const button = yield* place();
      const [first, second] = [yield* waiting, yield* waiting];
      yield* Fiber.interrupt(first);
      yield* turn;
      assert.deepStrictEqual([button.panel, told(second)], ["wallets", "waits"]);
      yield* Fiber.interrupt(second);
      yield* turn;
      assert.isNull(button.panel);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("leaves the list open that the person opened, when it is interrupted", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const button = yield* place();
      yield* button.open("wallets");
      const program = yield* waiting;
      yield* Fiber.interrupt(program);
      yield* turn;
      assert.strictEqual(button.panel, "wallets");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is refused when its list is closed, whatever other list the page has", () =>
    Effect.gen(function* () {
      yield* place("List");
      const button = yield* place();
      const program = yield* waiting;
      assert.strictEqual(button.panel, "wallets");
      yield* button.close;
      isRefusal(told(program));
    }).pipe(page({ wallets: [] })),
  );

  it.effect("leaves the wallet asked when it is interrupted", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      yield* place();
      const program = yield* waiting;
      yield* pick("one");
      yield* Fiber.interrupt(program);
      yield* turn;
      assert.strictEqual((yield* state).connection._tag, "Connecting");
      yield* one.yes;
      assert.strictEqual((yield* state).connection._tag, "Connected");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is answered when the button that had the list goes from the page", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const scope = yield* Scope.make();
      yield* Scope.provide(place(), scope);
      const program = yield* waiting;
      yield* TestClock.adjust("1 second");
      yield* Scope.close(scope, Exit.void);
      yield* turn;
      isRefusal(told(program));
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("ends with the layer", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const scope = yield* Scope.make();
      const ui = yield* Layer.buildWithScope(WalletUi.layer(), scope);
      const program = yield* Effect.gen(function* () {
        yield* place();
        return yield* waiting;
      }).pipe(Effect.provide(ui));
      yield* pick("one").pipe(Effect.provide(ui));
      yield* Scope.close(scope, Exit.void);
      yield* turn;
      assert.strictEqual(told(program), "interrupted");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("waits for the wallet of the last visit, and opens nothing when it answers", () => {
    const one = wallet("one", { isKnown: true });
    const initial: Connection.State = {
      _tag: "Reconnecting",
      wallet: "one",
      accounts: [alice],
      chainId: 1,
    };
    return Effect.gen(function* () {
      const button = yield* place();
      assert.strictEqual((yield* state).connection._tag, "Reconnecting");
      const program = yield* waiting;
      assert.strictEqual(told(program), "one");
      assert.deepStrictEqual(
        button.told.filter(({ _tag }) => _tag === "Open"),
        [],
      );
    }).pipe(page({ wallets: [one.wallet], initial }));
  });

  it.effect("opens the list when the wallet of the last visit has nothing any more", () => {
    const one = wallet("one");
    const initial: Connection.State = {
      _tag: "Reconnecting",
      wallet: "one",
      accounts: [alice],
      chainId: 1,
    };
    return Effect.gen(function* () {
      const button = yield* place();
      const program = yield* waiting;
      assert.deepStrictEqual([told(program), button.panel], ["waits", "wallets"]);
    }).pipe(page({ wallets: [one.wallet], initial }));
  });

  describe("in the wallet that the page is inside", () => {
    it.effect("asks it, with no list", () => {
      const safe = wallet("safe", { host: true });
      return Effect.gen(function* () {
        const button = yield* place();
        const program = yield* waiting;
        assert.deepStrictEqual([safe.asked, button.panel], [["eth_requestAccounts"], null]);
        yield* safe.yes;
        assert.strictEqual(told(program), "safe");
      }).pipe(page({ wallets: [safe.wallet, wallet("other").wallet] }));
    });

    it.effect("is refused when it says no, and asks it again the next time", () => {
      const safe = wallet("safe", { host: true });
      return Effect.gen(function* () {
        const first = yield* waiting;
        yield* safe.no;
        isRefusal(told(first));
        assert.isNull((yield* state).picked, "no list shows that failure");
        const second = yield* waiting;
        yield* safe.yes;
        assert.strictEqual(told(second), "safe");
      }).pipe(page({ wallets: [safe.wallet] }));
    });

    it.effect("asks it again for somebody who left it", () => {
      const safe = wallet("safe", { host: true });
      return Effect.gen(function* () {
        const ui = yield* WalletUi.WalletUi;
        yield* pick("safe");
        yield* safe.yes;
        yield* ui.disconnect;
        const program = yield* waiting;
        assert.deepStrictEqual(safe.asked, ["eth_requestAccounts"]);
        yield* safe.yes;
        assert.strictEqual(told(program), "safe");
      }).pipe(page({ wallets: [safe.wallet] }));
    });

    it.effect("waits for the question that is there already", () => {
      const safe = wallet("safe", { host: true });
      return Effect.gen(function* () {
        // as `Connection.page` does when the page opens
        yield* Effect.forkScoped(Connection.reconnect);
        yield* turn;
        const program = yield* waiting;
        assert.deepStrictEqual(safe.asked, ["eth_requestAccounts"]);
        yield* safe.no;
        isRefusal(told(program));
      }).pipe(page({ wallets: [safe.wallet] }));
    });

    it.effect("is refused with the button, or the program, that asked it first", () => {
      const safe = wallet("safe", { host: true });
      return Effect.gen(function* () {
        const [first, second] = [yield* waiting, yield* waiting];
        assert.deepStrictEqual(safe.asked, ["eth_requestAccounts"]);
        yield* safe.no;
        isRefusal(told(first));
        isRefusal(told(second));
        yield* pick("safe");
        const third = yield* waiting;
        yield* safe.fails({ code: -32603, message: "It broke" });
        isRefusal(told(third));
        assert.deepStrictEqual(safe.asked, [], "one no is for all who waited for it");
      }).pipe(page({ wallets: [safe.wallet] }));
    });
  });
});

describe("WalletUi.open", () => {
  it.effect("opens a panel of the button, or the list with nobody connected", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const button = yield* place();
      yield* WalletUi.open("networks");
      yield* turn;
      assert.strictEqual(button.panel, "wallets");
      yield* pick("one");
      yield* one.yes;
      yield* WalletUi.open("networks");
      yield* turn;
      assert.strictEqual(button.panel, "networks");
      yield* WalletUi.close;
      yield* turn;
      assert.isNull(button.panel);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("opens the last button that the person can reach", () =>
    Effect.gen(function* () {
      const section = () => {
        const element = document.createElement("section");
        document.body.append(element);
        return element;
      };
      const [seen, closed, faded, inert] = [section(), section(), section(), section()];
      closed.style.display = "none";
      faded.style.opacity = "0";
      inert.setAttribute("inert", "");
      const first = yield* place("Button", seen);
      const second = yield* place("Button", seen);
      const others = [
        yield* place("Button", closed),
        yield* place("Button", faded),
        yield* place("Button", inert),
      ];
      yield* WalletUi.open("wallets");
      yield* turn;
      assert.deepStrictEqual(
        [first, second, ...others].map(({ panel }) => panel),
        [null, "wallets", null, null, null],
      );
      // one that is open is the one, whichever is last
      yield* second.close;
      yield* first.open("wallets");
      yield* WalletUi.open("wallets");
      yield* turn;
      assert.deepStrictEqual([first.panel, second.panel], ["wallets", null]);
    }).pipe(page({ wallets: [] })),
  );

  it.effect("opens the button of the modal dialog that is over the page", () =>
    Effect.gen(function* () {
      const dialog = document.createElement("div");
      dialog.setAttribute("aria-modal", "true");
      document.body.append(dialog);
      const inside = yield* place("Button", dialog);
      const behind = yield* place("Button");
      yield* WalletUi.open("wallets");
      yield* turn;
      assert.deepStrictEqual([inside.panel, behind.panel], ["wallets", null]);
      // it is inert while it goes away
      yield* inside.close;
      dialog.setAttribute("inert", "");
      yield* WalletUi.open("wallets");
      yield* turn;
      assert.deepStrictEqual([inside.panel, behind.panel], [null, "wallets"]);
    }).pipe(page({ wallets: [] })),
  );

  it.effect("opens the button of the dialog that has the focus, when two are open", () =>
    Effect.gen(function* () {
      const dialog = () => {
        const element = document.createElement("div");
        element.setAttribute("aria-modal", "true");
        element.tabIndex = -1;
        document.body.append(element);
        return element;
      };
      const [front, back] = [dialog(), dialog()];
      const inFront = yield* place("Button", front);
      const inBack = yield* place("Button", back);
      front.focus();
      yield* WalletUi.open("wallets");
      yield* turn;
      assert.deepStrictEqual([inFront.panel, inBack.panel], ["wallets", null]);
    }).pipe(page({ wallets: [] })),
  );

  it.effect("gives the focus to a list that is in the page", () =>
    Effect.gen(function* () {
      const list = yield* place("List");
      yield* WalletUi.open("wallets");
      yield* turn;
      assert.deepStrictEqual(list.told, [{ _tag: "Open", panel: "wallets" }]);
    }).pipe(page({ wallets: [] })),
  );

  it.effect("asks the wallet that the page is inside, once", () => {
    const safe = wallet("safe", { host: true });
    return Effect.gen(function* () {
      const button = yield* place();
      yield* WalletUi.open("wallets");
      yield* WalletUi.open("wallets");
      yield* turn;
      assert.deepStrictEqual([safe.asked, button.panel], [["eth_requestAccounts"], null]);
    }).pipe(page({ wallets: [safe.wallet] }));
  });
});

describe("WalletUi.open, in between", () => {
  it.effect("does not ask again a wallet that the app itself asks", () => {
    const safe = wallet("safe", { host: true });
    return Effect.gen(function* () {
      yield* Effect.forkScoped(Effect.exit(Connection.connect(safe.wallet)));
      yield* turn;
      yield* WalletUi.open("wallets");
      yield* turn;
      assert.deepStrictEqual(safe.asked, ["eth_requestAccounts"]);
    }).pipe(page({ wallets: [safe.wallet] }));
  });

  it.effect(
    "has the panel of the account that is still there while another wallet is asked",
    () => {
      const [one, two] = [wallet("one"), wallet("two")];
      return Effect.gen(function* () {
        const button = yield* place();
        yield* pick("one");
        yield* one.yes;
        yield* pick("two");
        yield* WalletUi.open("networks");
        yield* turn;
        assert.strictEqual(button.panel, "networks");
      }).pipe(page({ wallets: [one.wallet, two.wallet] }));
    },
  );
});

describe("a layer that is released", () => {
  it.effect("opens nothing, and leaves no program waiting", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const ui = yield* Layer.buildWithScope(WalletUi.layer(), scope);
      yield* Scope.close(scope, Exit.void);
      const opening = yield* Effect.forkScoped(Effect.provide(WalletUi.open("wallets"), ui));
      yield* turn;
      assert.isDefined(opening.pollUnsafe());
      assert.strictEqual(document.body.childElementCount, 0);
    }).pipe(page({ wallets: [] })),
  );
});

describe("a button that draws later than it is told", () => {
  /** What it says is open is what the test gives, as a component that draws with the next frame. */
  const slow = Effect.gen(function* () {
    const ui = yield* WalletUi.WalletUi;
    const element = document.createElement("div");
    document.body.append(element);
    const says = yield* Queue.unbounded<WalletUi.Panel | null>();
    const told: Array<string> = [];
    yield* Effect.forkScoped(
      Stream.runForEach(ui.place(element, "Button", Stream.fromQueue(says)), ({ _tag }) =>
        Effect.sync(() => void told.push(_tag)),
      ),
    );
    yield* turn;
    return {
      told,
      says: (panel: WalletUi.Panel | null) => Effect.andThen(Queue.offer(says, panel), turn),
    };
  });

  it.effect("is not closed because it had nothing open before", () =>
    Effect.gen(function* () {
      const button = yield* slow;
      const program = yield* waiting;
      yield* button.says(null);
      assert.strictEqual(told(program), "waits");
      yield* button.says("wallets");
      assert.strictEqual(told(program), "waits");
      yield* button.says(null);
      isRefusal(told(program));
    }).pipe(page({ wallets: [] })),
  );

  it.effect("keeps the list that was opened before a program asked for it", () =>
    Effect.gen(function* () {
      const button = yield* slow;
      yield* WalletUi.open("wallets");
      const program = yield* waiting;
      yield* button.says("wallets");
      yield* Fiber.interrupt(program);
      yield* turn;
      assert.notInclude(button.told, "Close");
    }).pipe(page({ wallets: [] })),
  );

  it.effect("and goes from the page before that: the list opens elsewhere", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      yield* Scope.provide(slow, scope);
      const program = yield* waiting;
      yield* Scope.close(scope, Exit.void);
      yield* turn;
      assert.strictEqual(told(program), "waits");
      assert.isNotNull(document.querySelector('[role="dialog"]'));
      yield* WalletUi.close;
      yield* turn;
      isRefusal(told(program));
    }).pipe(page({ wallets: [] })),
  );

  it.effect("is closed as soon as it is told, though it never drew the panel", () =>
    Effect.gen(function* () {
      const button = yield* slow;
      const program = yield* waiting;
      yield* WalletUi.close;
      yield* turn;
      assert.deepStrictEqual(button.told, ["Open", "Close"]);
      isRefusal(told(program));
    }).pipe(page({ wallets: [] })),
  );
});

describe("a list in the page", () => {
  it.effect("that closes when a program is given up tells its own owner", () =>
    Effect.gen(function* () {
      const list = yield* place("List");
      const program = yield* waiting;
      assert.strictEqual(told(program), "waits");
      yield* WalletUi.close;
      yield* turn;
      assert.deepStrictEqual(list.told.at(-1), { _tag: "Close" });
    }).pipe(page({ wallets: [] })),
  );

  it.effect("has no account to show: that opens over the page", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const list = yield* place("List");
      yield* pick("one");
      yield* one.yes;
      yield* WalletUi.open("account");
      yield* turn;
      assert.notInclude(
        list.told.map(({ _tag }) => _tag),
        "Open",
      );
      assert.include(document.querySelector('[role="dialog"]')?.textContent, "0xf39F");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("leaves its code when another list still shows it", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        const scope = yield* Scope.make();
        yield* place("List");
        yield* Scope.provide(place("List"), scope);
        yield* pick("phone");
        yield* phone.code();
        yield* Scope.close(scope, Exit.void);
        yield* turn;
        assert.deepStrictEqual(phone.did, []);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  it.effect("gives up its code when the page takes it away", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        const scope = yield* Scope.make();
        yield* Scope.provide(place("List"), scope);
        yield* pick("phone");
        yield* phone.code();
        yield* Scope.close(scope, Exit.void);
        yield* turn;
        assert.deepStrictEqual(phone.did, ["cancel"]);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );
});

describe("a server", () => {
  it.effect("has no page: a program is refused, and is not left waiting", () => {
    const page_ = globalThis.document;
    return Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => Reflect.deleteProperty(globalThis, "document")),
        () => Effect.sync(() => Object.assign(globalThis, { document: page_ })),
      );
      isRefusal(yield* Effect.flip(WalletUi.connect));
      yield* WalletUi.open("wallets");
      yield* Effect.scoped(Layer.build(WalletUi.element()));
    }).pipe(page({ wallets: Wallets.of([]) }));
  });
});
