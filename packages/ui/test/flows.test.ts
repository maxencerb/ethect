// @vitest-environment happy-dom
/** Whole flows of a person and their wallet, over the real service, up to what is drawn. */
import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { Cause, Effect, Exit, Fiber, Scope } from "effect";
import { TestClock } from "effect/testing";
import { Connection, Signer } from "@ethect/core";
import { fr } from "../src/locales.ts";
import { WalletAccount } from "../src/WalletAccount.ts";
import { WalletButton, type WalletButtonProps } from "../src/WalletButton.ts";
import { WalletList } from "../src/WalletList.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { alice, bob, nodes, page, reaches, sees, showing, turn, wallet } from "./app.ts";
import { draw } from "./drawn.ts";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const button = (props: WalletButtonProps = {}) => draw(WalletButton, props);
const after = (time: Parameters<typeof TestClock.adjust>[0]) =>
  Effect.andThen(TestClock.adjust(time), turn);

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
  return Cause.hasInterruptsOnly(exit.cause)
    ? "interrupted"
    : (Cause.squash(exit.cause) as Signer.Rejected)._tag;
};

describe("a balance", () => {
  it.effect("is shown for its own account and its own network, and for no other", () => {
    const one = wallet("one");
    let answers = true;
    const { layer } = nodes(
      Effect.suspend(() => (answers ? Effect.succeed(7n * 10n ** 18n) : Effect.never)),
    );
    return Effect.gen(function* () {
      const app = yield* button({ show: ["name", "balance"], networkButton: false });
      const account = yield* draw(WalletAccount, {});
      const shown = () => [app, account].map((part) => part.text().includes("7 ETH"));
      yield* app.press("Connect wallet");
      yield* app.press("one");
      yield* one.yes;
      assert.deepStrictEqual(shown(), [true, true]);
      answers = false;
      yield* one.goes(8453);
      assert.deepStrictEqual(shown(), [false, false]);
      yield* one.goes(1);
      assert.deepStrictEqual(shown(), [true, true]);
      yield* one.has([bob]);
      assert.include(app.text(), "0x7099");
      assert.deepStrictEqual(shown(), [false, false]);
    }).pipe(page({ wallets: [one.wallet], nodes: layer }));
  });

  for (const [when, leaves, isBack] of [
    ["nobody sees the page", sees("hidden"), sees("visible")],
    ["they are offline", reaches(false), reaches(true)],
  ] as const) {
    it.effect(`is not read while ${when}, and is read as they come back`, () => {
      const one = wallet("one");
      const { asked, layer } = nodes();
      return Effect.gen(function* () {
        const app = yield* button({ show: ["balance"] });
        yield* app.press("Connect wallet");
        yield* app.press("one");
        yield* one.yes;
        for (const time of ["10 minutes", "1 second"] as const) {
          const before = asked.length;
          yield* leaves;
          yield* after(time);
          assert.lengthOf(asked, before);
          yield* isBack;
          assert.lengthOf(asked, before + 1);
        }
      }).pipe(page({ wallets: [one.wallet], nodes: layer }));
    });
  }

  it.effect("is read as they are back from the app of their wallet, and not behind it", () => {
    const one = wallet("one");
    const { asked, layer } = nodes(Effect.succeed(7n * 10n ** 18n));
    return Effect.gen(function* () {
      const app = yield* button({ show: ["balance"] });
      yield* app.press("Connect wallet");
      yield* app.press("one");
      // a phone may drop what the page asks from here on, and not say it
      yield* sees("hidden");
      yield* one.yes;
      yield* one.goes(8453);
      yield* after("10 minutes");
      assert.deepStrictEqual(asked, []);
      yield* sees("visible");
      assert.include(app.text(), "7 ETH");
      assert.deepStrictEqual(asked, [8453]);
    }).pipe(page({ wallets: [one.wallet], nodes: layer }));
  });
});

describe("a wallet that is asked", () => {
  it.effect("and is slow is shown as asked, once the list is closed too", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const app = yield* button();
      yield* app.press("Connect wallet");
      yield* app.press("one");
      yield* after("300 millis");
      assert.include(app.text(), "Confirm in one");
      yield* app.press("Close");
      assert.include(app.text(), "Connecting…");
      // the button brings its screen back, and asks nothing
      yield* app.press("Connecting…");
      assert.include(app.text(), "Confirm in one");
      assert.deepStrictEqual(one.asked, ["eth_requestAccounts"]);
      yield* app.press("Close");
      yield* one.yes;
      assert.include(app.text(), "0xf39F…2266");
      assert.isNull(app.model().panel);
      assert.deepStrictEqual(app.events, [
        { _tag: "Connected", wallet: "one", accounts: [alice], chainId: 1 },
      ]);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("waits in the list for who went back, and is not asked twice", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const app = yield* button();
      yield* app.press("Connect wallet");
      yield* app.press("one");
      yield* after("300 millis");
      yield* app.press("Choose another wallet");
      assert.match(app.text(), /oneWaiting/);
      yield* app.press("one");
      assert.include(app.text(), "Confirm in one");
      assert.lengthOf(one.asked, 1);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("and says no with the list closed opens nothing, and leaves nothing", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const app = yield* button();
      yield* app.press("Connect wallet");
      yield* app.press("one");
      yield* after("300 millis");
      yield* app.press("Close");
      yield* one.no;
      assert.strictEqual(app.text(), "Connect wallet");
      yield* app.press("Connect wallet");
      assert.include(app.text(), "oneInstalled");
      assert.deepStrictEqual(app.events, []);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("and answers at once shows no screen", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const app = yield* button();
      yield* app.press("Connect wallet");
      yield* app.press("one");
      assert.include(app.text(), "Connect wallet");
      assert.notInclude(app.text(), "Confirm in one");
      yield* one.yes;
      yield* after("1 second");
      assert.notInclude(app.text(), "Confirm in one");
      assert.isNull(app.model().panel);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("while there is an account leaves that one where it is, until it says yes", () => {
    const [one, two] = [wallet("one"), wallet("Other", { accounts: [bob] })];
    return Effect.gen(function* () {
      const app = yield* button();
      yield* app.press("Connect wallet");
      yield* app.press("one");
      yield* one.yes;
      yield* app.press("0xf39F");
      yield* app.press("Switch wallet");
      yield* app.press("Other");
      yield* after("300 millis");
      yield* app.press("Close");
      assert.include(app.text(), "0xf39F…2266A request waits in Other");
      yield* app.press("0xf39F");
      assert.include(app.text(), "Account");
      yield* app.press("Close");
      yield* two.yes;
      assert.include(app.text(), "0x7099…79C8");
      assert.notInclude(app.text(), "waits");
      assert.deepStrictEqual(
        app.events.map((event) => ("wallet" in event ? event.wallet : event._tag)),
        ["one", "Other"],
      );
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  });

  it.effect("can be left for another one, and cannot come back by a late answer", () => {
    const [one, two] = [wallet("one"), wallet("Other", { accounts: [bob] })];
    return Effect.gen(function* () {
      const app = yield* button();
      yield* app.press("Connect wallet");
      yield* app.press("one");
      yield* after("300 millis");
      yield* app.press("Choose another wallet");
      yield* app.press("Other");
      yield* after("300 millis");
      assert.include(app.text(), "Confirm in Other");
      yield* one.yes;
      assert.include(app.text(), "Confirm in Other");
      yield* two.yes;
      assert.include(app.text(), "0x7099…79C8");
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  });
});

describe("a code", () => {
  it.effect("is given up as the list is closed, and the button says so", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        const app = yield* button();
        yield* app.press("Connect wallet");
        yield* app.press("phone");
        assert.include(app.text(), "One moment…");
        yield* phone.code();
        assert.isTrue(app.has("Copy link"));
        yield* app.press("Close");
        assert.include(phone.did, "cancel");
        assert.strictEqual(app.text(), "Connect wallet");
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );

  it.effect("stays asked when the person goes back, and has its screen again", () =>
    Effect.gen(function* () {
      const phone = yield* showing("phone");
      yield* Effect.gen(function* () {
        const app = yield* button();
        yield* app.press("Connect wallet");
        yield* app.press("phone");
        yield* phone.code();
        yield* app.press("Back");
        assert.match(app.text(), /phoneWaiting/);
        assert.deepStrictEqual(phone.did, []);
        yield* app.press("phone");
        assert.isTrue(app.has("Copy link"));
        assert.lengthOf(phone.asked, 1);
      }).pipe(page({ wallets: [phone.wallet] }));
    }),
  );
});

describe("a program that waits for the connection", () => {
  it.effect("is refused as the person closes the list, and told of the wallet they pick", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const app = yield* button();
      const first = yield* waiting;
      assert.strictEqual(app.model().panel, "wallets");
      yield* app.press("Close");
      assert.strictEqual(told(first), "SignerRejected");
      const second = yield* waiting;
      yield* app.press("one");
      yield* after("300 millis");
      yield* app.press("Close");
      assert.strictEqual(told(second), "waits");
      yield* one.no;
      assert.strictEqual(told(second), "SignerRejected");
      const third = yield* waiting;
      yield* app.press("one");
      yield* one.yes;
      assert.strictEqual(told(third), "one");
      assert.isNull(app.model().panel);
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("closes the list as it is interrupted, not one that the person opened", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const app = yield* button();
      const first = yield* waiting;
      yield* Fiber.interrupt(first);
      yield* turn;
      assert.isNull(app.model().panel);
      yield* app.press("Connect wallet");
      const second = yield* waiting;
      yield* Fiber.interrupt(second);
      yield* turn;
      assert.strictEqual(app.model().panel, "wallets");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is refused when the button leaves the page with the list", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const scope = yield* Scope.make();
      yield* Scope.provide(button(), scope);
      const program = yield* waiting;
      yield* after("1 second");
      yield* Scope.close(scope, Exit.void);
      yield* turn;
      assert.strictEqual(told(program), "SignerRejected");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("opens one list on a page with two buttons, and one of them says what waits", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const [first, second] = [yield* button(), yield* button()];
      const program = yield* waiting;
      assert.deepStrictEqual([first.model().panel, second.model().panel], [null, "wallets"]);
      yield* second.press("one");
      yield* one.yes;
      assert.strictEqual(told(program), "one");
      assert.include(first.text(), "0xf39F…2266");
      const signing = yield* Effect.forkScoped(Signer.signMessage("Hello"));
      yield* turn;
      yield* after("1 second");
      assert.deepStrictEqual(
        [first, second].map((app) => app.text().includes("Review the message in one")),
        [false, true],
      );
      yield* one.yes;
      assert.strictEqual((yield* Fiber.await(signing))._tag, "Success");
      assert.notInclude(second.text(), "Review the message");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("is answered in a list of the page, which closes nothing", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const list = yield* draw(WalletList, {});
      const program = yield* waiting;
      yield* list.press("one");
      yield* after("300 millis");
      assert.include(list.text(), "Confirm in one");
      yield* one.yes;
      assert.strictEqual(told(program), "one");
      assert.include(list.text(), "oneRecent");
    }).pipe(page({ wallets: [one.wallet] }));
  });
});

describe("an account", () => {
  const connected = Effect.fnUntraced(function* (one: ReturnType<typeof wallet>) {
    const app = yield* button();
    yield* app.press("Connect wallet");
    yield* app.press(one.wallet.id);
    yield* one.yes;
    return app;
  });

  it.effect("that leaves by itself takes its panels with it", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const app = yield* connected(one);
      for (const panel of ["0xf39F", "Switch network"]) {
        yield* app.press(panel);
        assert.isNotNull(app.model().panel);
        yield* one.locks;
        assert.isNull(app.model().panel);
        assert.strictEqual(app.text(), "Connect walletDisconnected");
        yield* one.has([alice]);
        assert.include(app.text(), "0xf39F…2266");
      }
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("of the last visit is marked until its wallet says that it is so", () => {
    const one = wallet("one", { isKnown: true });
    const initial = {
      _tag: "Reconnecting",
      wallet: "one",
      accounts: [alice],
      chainId: 1,
    } as const;
    return Effect.gen(function* () {
      const app = yield* button({ initial });
      assert.include(app.text(), "0xf39F…2266Checking your wallet");
      assert.deepStrictEqual(app.events, []);
      yield* Connection.reconnect;
      yield* turn;
      assert.include(app.text(), "0xf39F…2266");
      assert.notInclude(app.text(), "Checking your wallet");
      assert.deepStrictEqual(app.events, [
        { _tag: "Connected", wallet: "one", accounts: [alice], chainId: 1 },
      ]);
    }).pipe(page({ wallets: [one.wallet], initial }));
  });

  it.effect("that is changed in the wallet is changed on the page", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const app = yield* connected(one);
      yield* app.press("0xf39F");
      yield* one.has([bob, alice]);
      assert.notInclude(app.text(), "0xf39F…2266");
      assert.include(app.text(), "0x7099…79C8");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("goes to another network from its panel and back, and from its button", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const app = yield* connected(one);
      yield* app.press("0xf39F");
      yield* app.press("NetworkEthereum");
      yield* app.press("Base");
      assert.include(app.text(), "Confirm the network change in one");
      yield* one.yes;
      assert.strictEqual(app.model().panel, "account");
      yield* app.press("Close");
      yield* app.press("Switch network");
      yield* app.press("Ethereum");
      yield* one.no;
      assert.include(app.text(), "The network change wasn’t approved in one.");
      yield* app.press("Try again");
      yield* one.yes;
      assert.isNull(app.model().panel);
      assert.deepStrictEqual(
        app.events.flatMap((event) => (event._tag === "SwitchedNetwork" ? event.chainId : [])),
        [8453, 1],
      );
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("has a change of network said once: in its panel, then by the button", () => {
    const one = wallet("one");
    const asks = "Confirm the network change in one";
    return Effect.gen(function* () {
      const app = yield* connected(one);
      yield* app.press("Switch network");
      yield* app.press("Base");
      yield* after("2 seconds");
      assert.lengthOf(app.text().split(asks), 2);
      yield* app.press("Close");
      yield* after("2 seconds");
      assert.notInclude(app.text(), asks);
      assert.include(app.text(), "A request waits in one");
      yield* app.press("0xf39F");
      assert.lengthOf(app.text().split(asks), 2);
      yield* one.yes;
      assert.notInclude(app.text(), asks);
      assert.include(app.text(), "Now on Base");
    }).pipe(page({ wallets: [one.wallet] }));
  });

  it.effect("has nothing of another wallet on the screen of a network", () =>
    Effect.gen(function* () {
      const one = wallet("one");
      const two = yield* showing("two", { kind: "passkey" });
      yield* Effect.gen(function* () {
        const app = yield* button();
        yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
        yield* turn;
        yield* one.yes;
        yield* app.press("Switch network");
        yield* app.press("Base");
        yield* Effect.forkScoped(Effect.exit(Connection.connect(two.wallet)));
        yield* turn;
        yield* two.window;
        assert.include(app.text(), "Confirm the network change in one.");
        assert.isFalse(app.has("Open one"), "it would open the window of two");
      }).pipe(page({ wallets: [one.wallet, two.wallet] }));
    }),
  );

  it.effect("has what waits in its wallet said, closed, and said again", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const app = yield* connected(one);
      yield* Effect.forkScoped(Signer.signMessage("Hello"));
      yield* turn;
      assert.include(app.text(), "A request waits in one");
      assert.notInclude(app.text(), "Review the message in one");
      yield* after("1 second");
      assert.include(app.text(), "Review the message in one");
      yield* app.press("Close");
      assert.notInclude(app.text(), "Review the message in one");
      assert.include(app.text(), "A request waits in one");
      yield* app.press("0xf39F");
      assert.include(app.text(), "Review the message in one");
      yield* one.yes;
      assert.notInclude(app.text(), "waits");
      assert.notInclude(app.text(), "Review");
    }).pipe(page({ wallets: [one.wallet] }));
  });
});

describe("a page with no button", () => {
  it.effect("has the list added for a program, as the app says that it looks", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const program = yield* waiting;
      const added = document.body.lastElementChild!;
      const part = added.querySelector<HTMLElement>(".ethect-part")!;
      assert.strictEqual(part.lang, "fr");
      assert.strictEqual(part.style.getPropertyValue("--ethect-accent"), "red");
      assert.include(added.textContent, fr["selector.title"]);
      assert.lengthOf(added.querySelectorAll(".ethect-trigger"), 0);
      yield* WalletUi.close;
      yield* turn;
      assert.strictEqual(told(program), "SignerRejected");
      yield* Effect.promise(() =>
        vi.waitFor(() => assert.strictEqual(document.body.children.length, 0)),
      );
    }).pipe(page({ wallets: [one.wallet], language: fr, theme: { accent: "red" } }));
  });

  it.effect("has a button of its own by the time a program asks again", () => {
    const one = wallet("one");
    return Effect.gen(function* () {
      const first = yield* waiting;
      yield* WalletUi.close;
      yield* turn;
      assert.strictEqual(told(first), "SignerRejected");
      const app = yield* button();
      yield* waiting;
      assert.strictEqual(app.model().panel, "wallets");
    }).pipe(page({ wallets: [one.wallet] }));
  });
});
