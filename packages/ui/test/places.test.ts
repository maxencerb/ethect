// @vitest-environment happy-dom
/** What is open, and what has to be pressed, is where the person can see it and press it. */
import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { Effect, Exit, Fiber, Scope } from "effect";
import { TestClock } from "effect/testing";
import { Connection, Signer } from "@ethect/core";
import { WalletButton, type WalletButtonProps } from "../src/WalletButton.ts";
import { WalletRequest } from "../src/WalletRequest.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { page, place, showing, state, turn, wallet } from "./app.ts";
import { draw } from "./drawn.ts";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const after = (time: Parameters<typeof TestClock.adjust>[0]) =>
  Effect.andThen(TestClock.adjust(time), turn);

/** A part of the page, which its app hides and shows. */
const section = () => {
  const element = document.createElement("section");
  document.body.append(element);
  // a browser gives the focus to nothing that is not drawn, and happy-dom does
  const real = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "focus")!;
  vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, how) {
    const isDrawn = element.style.display !== "none" || !element.contains(this);
    if (isDrawn) real.value.call(this, how);
  });
  return {
    element,
    hide: Effect.sync(() => void (element.style.display = "none")),
    show: Effect.sync(() => void (element.style.display = "")),
  };
};

/** What is drawn at the end of the page, by the package itself. */
const added = () => {
  const last = document.body.lastElementChild;
  return last?.querySelector(".ethect-button") == null || last.localName === "section"
    ? undefined
    : last;
};
const textOf = (element: Element | undefined) => {
  const copy = element?.cloneNode(true) as Element | undefined;
  for (const gone of copy?.querySelectorAll("[inert]") ?? []) gone.remove();
  return copy?.textContent ?? "";
};
const press = (around: Element | undefined, name: string) =>
  Effect.andThen(
    Effect.sync(() => {
      const found = [...(around?.querySelectorAll("button, a") ?? [])].find(
        (one) => one.getAttribute("aria-label") === name || one.textContent?.includes(name),
      );
      (found as HTMLElement).click();
    }),
    turn,
  );

const signing = Effect.andThen(Effect.forkScoped(Signer.signMessage("Hello")), turn);

/** A page whose person is connected, with a button in a part of it, and a wallet that has a window. */
const connected = Effect.fnUntraced(function* (
  one: Effect.Success<ReturnType<typeof showing>>,
  props: WalletButtonProps = {},
) {
  const menu = section();
  const app = yield* draw(WalletButton, props, menu.element);
  yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
  yield* turn;
  yield* one.yes;
  assert.include(app.text(), "0xf39F");
  return { app, menu };
});

/** Over a page with a wallet that opens in a window. */
const withWindow = <A, E, R>(
  test: (one: Effect.Success<ReturnType<typeof showing>>) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const one = yield* showing("one", { kind: "passkey" });
    return yield* test(one).pipe(page({ wallets: [one.wallet] }));
  });

describe("what has to be pressed", () => {
  it.effect("is at the button, when that can be reached", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        const { app } = yield* connected(one);
        yield* signing;
        yield* one.window;
        assert.include(app.text(), "Open one");
        assert.isUndefined(added());
        yield* one.yes;
        assert.notInclude(app.text(), "Open one");
      }),
    ),
  );

  it.effect("is at the end of the page when the button is in a closed menu, then goes", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        const { app, menu } = yield* connected(one);
        yield* menu.hide;
        yield* signing;
        assert.isUndefined(added());
        yield* one.window;
        assert.include(textOf(added()), "Open one");
        assert.notInclude(app.text(), "Open one");
        yield* press(added(), "Open one");
        assert.include(one.did, "open");
        yield* one.yes;
        assert.isUndefined(added());
      }),
    ),
  );

  it.effect("is over a dialog that hides the rest of the page", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        const { menu } = yield* connected(one);
        const dialog = document.createElement("div");
        dialog.setAttribute("role", "dialog");
        dialog.innerHTML = "<button>Pay</button>";
        document.body.append(dialog);
        menu.element.setAttribute("aria-hidden", "true");
        dialog.querySelector("button")!.focus();
        yield* signing;
        yield* one.window;
        assert.include(textOf(dialog.lastElementChild!), "Open one");
        yield* one.yes;
        assert.lengthOf(dialog.children, 1);
      }),
    ),
  );

  it.effect("is there on a page with no button, for what needs one", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
        yield* turn;
        yield* one.yes;
        yield* signing;
        yield* after("2 seconds");
        assert.lengthOf(document.body.children, 0);
        yield* one.window;
        assert.include(textOf(added()), "Open one");
        yield* one.yes;
        assert.lengthOf(document.body.children, 0);
      }),
    ),
  );

  it.effect(
    "is given up as they close it on a page with no button, which cannot say it again",
    () =>
      withWindow((one) =>
        Effect.gen(function* () {
          yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
          yield* turn;
          yield* one.yes;
          yield* signing;
          yield* one.window;
          yield* press(added(), "Close");
          assert.deepStrictEqual(one.did, ["cancel"]);
          yield* after("2 seconds");
          assert.isUndefined(added());
        }),
      ),
  );

  it.effect("follows when the menu closes over it, and does not go back and forth", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        const { app, menu } = yield* connected(one);
        yield* signing;
        yield* one.window;
        assert.include(app.text(), "Open one");
        yield* menu.hide;
        yield* after("1 second");
        assert.include(textOf(added()), "Open one");
        assert.notInclude(app.text(), "Open one");
        yield* menu.show;
        yield* after("2 seconds");
        assert.include(textOf(added()), "Open one");
        assert.notInclude(app.text(), "Open one");
      }),
    ),
  );

  it.effect("stays closed once they closed it, until they press a button that has the mark", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        const { app, menu } = yield* connected(one);
        yield* menu.hide;
        yield* signing;
        yield* one.window;
        yield* press(added(), "Close");
        yield* after("2 seconds");
        assert.isUndefined(added());
        yield* menu.show;
        yield* after("2 seconds");
        assert.include(app.text(), "A request waits in one");
        assert.notInclude(app.text(), "Open one");
        assert.deepStrictEqual(one.did, []);
        yield* app.press("0xf39F");
        assert.include(app.text(), "Open one");
        assert.isNull(app.model().panel);
      }),
    ),
  );

  it.effect("is for the app to show, when its button says so", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        const { menu } = yield* connected(one, { requests: false });
        yield* menu.hide;
        yield* signing;
        yield* one.window;
        yield* after("2 seconds");
        assert.isUndefined(added());
      }),
    ),
  );

  it.effect("is where the app has it, and nowhere else", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        const { menu } = yield* connected(one, { requests: false });
        yield* menu.hide;
        const its = yield* draw(WalletRequest, {});
        yield* signing;
        yield* one.window;
        yield* after("2 seconds");
        assert.include(its.text(), "Open one");
        assert.lengthOf(document.querySelectorAll("dialog"), 1);
      }),
    ),
  );
});

describe("what says that the wallet waits", () => {
  it.effect("is one of all that could: the same for as long as the person can reach it", () =>
    Effect.gen(function* () {
      const [header, menu] = [section(), section()];
      const first = yield* place("Request", header.element);
      const second = yield* place("Request", menu.element);
      const leads = () => [first.leads, second.leads];
      assert.deepStrictEqual(leads(), [true, false]);
      yield* header.hide;
      const third = yield* place("Request", menu.element);
      assert.deepStrictEqual([...leads(), third.leads], [false, false, true]);
      yield* header.show;
      const scope = yield* Scope.make();
      const fourth = yield* Scope.provide(place("Request", menu.element), scope);
      assert.deepStrictEqual([...leads(), third.leads, fourth.leads], [false, false, true, false]);
      // nothing is seen: it is one of them all the same
      yield* header.hide;
      yield* menu.hide;
      yield* Scope.close(scope, Exit.void);
      yield* turn;
      assert.deepStrictEqual([...leads(), third.leads], [false, false, true]);
    }).pipe(page({ wallets: [] })),
  );
});

describe("the place that says it", () => {
  it.effect("is another one, once it goes from the page", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const first = yield* Scope.provide(place("Request"), scope);
      const second = yield* place("Request");
      assert.deepStrictEqual([first.leads, second.leads], [true, false]);
      yield* Scope.close(scope, Exit.void);
      yield* turn;
      assert.isTrue(second.leads);
    }).pipe(page({ wallets: [] })),
  );

  it.effect("is none that nobody sees, for what has to be pressed", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        const [header, menu] = [section(), section()];
        yield* place("Request", header.element);
        yield* menu.hide;
        const hidden = yield* place("Request", menu.element);
        yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
        yield* turn;
        yield* one.yes;
        yield* signing;
        yield* header.hide;
        yield* one.window;
        // a dialog that opens in there would hold the page, and show nothing
        assert.deepStrictEqual(hidden.told, []);
      }),
    ),
  );
});

describe("a button that has a panel open", () => {
  it.effect("is the one that says what waits", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const [first, second] = [yield* place(), yield* place()];
      const says = yield* place("Request", first.element);
      const other = yield* place("Request", second.element);
      yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
      yield* turn;
      yield* one.yes;
      yield* (says.leads ? second : first).open("account");
      const [here, there] = says.leads ? [other, says] : [says, other];
      yield* signing;
      assert.deepStrictEqual([here.leads, there.leads], [true, false]);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("stays, on a page with none, when what waited there is answered", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
        yield* turn;
        yield* one.yes;
        yield* signing;
        yield* one.window;
        assert.include(textOf(added()), "Open one");
        yield* WalletUi.open("account");
        yield* after("2 seconds");
        yield* one.yes;
        yield* after("2 seconds");
        assert.include(textOf(added()), "0xf39F");
      }),
    ),
  );
});

describe("what the page is quiet about", () => {
  const ask = (to: number) =>
    Effect.andThen(Effect.forkScoped(Effect.exit(Connection.switchChain(to))), turn);
  const told = Effect.map(state, ({ quiet, waiting }) =>
    waiting === null ? null : [waiting.for, waiting.id === quiet ? "quiet" : "said"],
  );
  const pick = Effect.andThen(
    WalletUi.WalletUi.use((ui) => ui.pick("one")),
    turn,
  );
  const move = Effect.andThen(
    WalletUi.WalletUi.use((ui) => ui.move(8453)),
    turn,
  );

  it.effect("is the network that they picked, and not what the app asks for meanwhile", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      yield* place("Request");
      yield* pick;
      yield* one.yes;
      yield* move;
      assert.deepStrictEqual(yield* told, ["Switch", "quiet"]);
      yield* signing;
      assert.deepStrictEqual(yield* told, ["Sign", "said"]);
      yield* one.no;
      yield* one.yes;
      assert.isNull(yield* told);
      // the panel still says that they refused: that is not what waits now
      yield* ask(10);
      assert.deepStrictEqual(yield* told, ["Switch", "said"]);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is not that network, on a page that has nothing to say it again", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      yield* place("Button");
      yield* pick;
      yield* one.yes;
      yield* move;
      assert.deepStrictEqual(yield* told, ["Switch", "said"]);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("stays so when the wallet goes on with what they closed", () =>
    withWindow((one) =>
      Effect.gen(function* () {
        const { dismiss } = yield* WalletUi.WalletUi;
        yield* connected(one);
        yield* signing;
        yield* dismiss;
        assert.deepStrictEqual(yield* told, ["Sign", "quiet"]);
        yield* one.window;
        assert.deepStrictEqual(yield* told, ["Sign", "quiet"]);
      }),
    ),
  );

  it.effect("is not given up when a phone may still answer it", () =>
    Effect.gen(function* () {
      const one = yield* showing("one");
      yield* Effect.gen(function* () {
        const { dismiss } = yield* WalletUi.WalletUi;
        yield* pick;
        yield* one.yes;
        const signed = yield* Effect.forkScoped(Signer.signMessage("Hello"));
        yield* turn;
        yield* one.app("https://one.app/wc?requestId=1");
        yield* dismiss;
        yield* turn;
        assert.deepStrictEqual(one.did, []);
        yield* one.yes;
        assert.isTrue(Exit.isSuccess(yield* Fiber.await(signed)));
      }).pipe(page({ wallets: [one.wallet] }));
    }),
  );

  it.effect("is said, now and again, where the person is by then", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const { dismiss, remind } = yield* WalletUi.WalletUi;
      const [header, menu] = [section(), section()];
      const first = yield* place("Request", header.element);
      const second = yield* place("Request", menu.element);
      yield* pick;
      yield* one.yes;
      assert.deepStrictEqual([first.leads, second.leads], [true, false]);
      yield* header.hide;
      yield* signing;
      assert.deepStrictEqual([first.leads, second.leads], [false, true]);
      yield* dismiss;
      yield* header.show;
      yield* menu.hide;
      yield* remind;
      yield* turn;
      assert.deepStrictEqual([first.leads, second.leads], [true, false]);
    }).pipe(page({ wallets: [one.wallet] }));
  });
});

describe("two buttons", () => {
  it.effect("say once what waits, and either brings back what they closed", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const [first, second] = [yield* draw(WalletButton, {}), yield* draw(WalletButton, {})];
      yield* first.press("Connect wallet");
      yield* first.press("one");
      yield* one.yes;
      yield* signing;
      yield* after("1 second");
      const says = () => [first, second].filter((app) => app.text().includes("Review the message"));
      assert.lengthOf(says(), 1);
      yield* says()[0]!.press("Close");
      assert.lengthOf(says(), 0);
      for (const app of [first, second]) {
        assert.include(app.text(), "A request waits in one");
        yield* app.press("0xf39F");
        assert.lengthOf(says(), 1);
        yield* says()[0]!.press("Close");
      }
    }).pipe(page({ wallets: [one.wallet] }));
  });
});

describe("the list of a button in a menu", () => {
  const one = () => wallet("one");

  it.effect("stays on the screen when the menu hides with the press", () => {
    const person = one();
    return Effect.gen(function* () {
      const menu = section();
      const app = yield* draw(WalletButton, {}, menu.element);
      menu.element.addEventListener("click", () => void (menu.element.style.display = "none"));
      yield* app.press("Connect wallet");
      yield* after("200 millis");
      assert.isNull(app.model().panel);
      assert.include(textOf(added()), "oneInstalled");
      yield* press(added(), "one");
      yield* person.yes;
      assert.include(app.text(), "0xf39F");
    }).pipe(page({ wallets: [person.wallet] }));
  });

  it.effect("stays when the menu goes from the page with the press", () => {
    const person = one();
    return Effect.gen(function* () {
      const menu = section();
      const scope = yield* Scope.make();
      const app = yield* Scope.provide(draw(WalletButton, {}, menu.element), scope);
      yield* app.press("Connect wallet");
      yield* Scope.close(scope, Exit.void);
      yield* turn;
      assert.include(textOf(added()), "oneInstalled");
      yield* press(added(), "Close");
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 100)));
      assert.isUndefined(added());
    }).pipe(page({ wallets: [person.wallet] }));
  });

  it.effect("goes with a button that goes later: the page is another one", () => {
    const person = one();
    return Effect.gen(function* () {
      const scope = yield* Scope.make();
      const app = yield* Scope.provide(draw(WalletButton, {}), scope);
      yield* app.press("Connect wallet");
      yield* after("2 seconds");
      yield* Scope.close(scope, Exit.void);
      yield* after("2 seconds");
      assert.isUndefined(added());
    }).pipe(page({ wallets: [person.wallet] }));
  });

  it.effect("keeps the program that waits for it", () => {
    const person = one();
    return Effect.gen(function* () {
      const menu = section();
      yield* draw(WalletButton, {}, menu.element);
      const program = yield* Effect.forkScoped(WalletUi.connect);
      yield* turn;
      yield* menu.hide;
      yield* after("1 second");
      assert.isUndefined(program.pollUnsafe());
      yield* press(added(), "one");
      yield* person.yes;
      assert.strictEqual((yield* Fiber.join(program)).wallet, "one");
    }).pipe(page({ wallets: [person.wallet] }));
  });
});

describe("a press on Escape", () => {
  const escape = (at: Element) =>
    Effect.andThen(
      Effect.sync(() =>
        at.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        ),
      ),
      turn,
    );

  it.effect("in the list closes the list, and the page does not hear of it", () => {
    const heard: Array<string> = [];
    const hear = (event: KeyboardEvent) => void heard.push(event.key);
    return Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => document.addEventListener("keydown", hear, { capture: true })),
        () => Effect.sync(() => document.removeEventListener("keydown", hear, { capture: true })),
      );
      const app = yield* draw(WalletButton, {});
      yield* app.press("Connect wallet");
      yield* escape(app.find('[role="dialog"]')!);
      assert.isNull(app.model().panel);
      assert.deepStrictEqual(heard, []);
      // with nothing open it is for the page
      yield* escape(app.find("button")!);
      assert.deepStrictEqual(heard, ["Escape"]);
    }).pipe(page({ wallets: [wallet("one").wallet] }));
  });
});
