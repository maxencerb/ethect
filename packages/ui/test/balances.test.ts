// @vitest-environment happy-dom
/** The balance, as all that show it have it: the button, the panel, and a part of the page of the app. */
import { afterEach, assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { TestClock } from "effect/testing";
import { Command, Query, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { WalletAccount } from "../src/WalletAccount.ts";
import { WalletButton } from "../src/WalletButton.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { alice, faults, nodes, page, turn, wallet } from "./app.ts";
import { draw } from "./drawn.ts";

afterEach(() => {
  document.body.replaceChildren();
});

const ether = 10n ** 18n;
const after = (time: Parameters<typeof TestClock.adjust>[0]) =>
  Effect.andThen(TestClock.adjust(time), turn);
/** The person connects a wallet with the button. */
const connect = Effect.fnUntraced(function* (
  app: { readonly press: (name: string) => Effect.Effect<void> },
  one: ReturnType<typeof wallet>,
) {
  yield* app.press("Connect wallet");
  yield* app.press("one");
  yield* one.yes;
});

/** What the panel says of the balance. */
const lineOf = ({ container }: { readonly container: Element }) =>
  [...container.querySelectorAll(".ethect-line")]
    .map(({ textContent }) => textContent)
    .find((line) => line?.startsWith("Balance"));

// --- a page of an app -----------------------------------------------------------------------

/** Pays. What it changes is read again. */
class Pay extends Command.Service<Pay>()("Pay", { invalidates: () => [WalletUi.GetBalance] }) {}

const Message = UiSchema.TaggedEnum({ ClickedPay: {} });

/** Has the button in its header, and says itself what alice has. */
const Shop = Html.component({
  name: "Shop",
  model: Schema.Null,
  message: Message,
  queries: {
    balance: { query: WalletUi.GetBalance, args: () => ({ address: alice, chainId: 1 }) },
  },
}).make({
  init: () => null,
  update: { ClickedPay: ($) => $.run(Pay.make()) },
  view: (h) =>
    h.main(
      WalletButton(h, {
        props: { show: ["balance"] },
        onEmit: {
          Connected: () => undefined,
          Disconnected: () => undefined,
          SwitchedNetwork: () => undefined,
        },
      }),
      h.p(
        AsyncResult.builder(h.queries.balance)
          .onSuccess((wei) => `You have ${wei / ether}`)
          .orNull(),
      ),
      h.button.on("click", Message.ClickedPay()).children("Pay"),
    ),
});

describe("a balance", () => {
  it.effect("is read once for all that show it, and again every 15 seconds", () => {
    const one = wallet("one");
    let has = 7n * ether;
    const { asked, layer } = nodes(Effect.sync(() => has));
    return Effect.gen(function* () {
      const shop = yield* draw(Shop, {});
      yield* connect(shop, one);
      assert.include(shop.text(), "You have 7");
      yield* shop.press("7 ETH");
      assert.strictEqual(lineOf(shop), "Balance7 ETH");
      assert.deepStrictEqual(asked, [1]);
      yield* after("14 seconds");
      assert.deepStrictEqual(asked, [1]);
      has = 5n * ether;
      yield* after("1 second");
      assert.deepStrictEqual(asked, [1, 1]);
      assert.include(shop.text(), "You have 5");
      assert.strictEqual(lineOf(shop), "Balance5 ETH");
    }).pipe(
      Effect.provide(Pay.toLayer(() => Effect.void)),
      page({ wallets: [one.wallet], nodes: layer }),
    );
  });

  it.effect("is read again as a payment of the app is over", () => {
    const one = wallet("one");
    let has = 7n * ether;
    const { asked, layer } = nodes(Effect.sync(() => has));
    const pays = Pay.toLayer(() => Effect.sync(() => void (has = 4n * ether)));
    return Effect.gen(function* () {
      const shop = yield* draw(Shop, {});
      yield* connect(shop, one);
      yield* after("10 seconds");
      yield* shop.press("Pay");
      assert.include(shop.text(), "You have 4");
      assert.include(shop.text(), "4 ETH");
      assert.deepStrictEqual(asked, [1, 1]);
      // the next one is 15 seconds after that
      yield* after("14 seconds");
      assert.deepStrictEqual(asked, [1, 1]);
      yield* after("1 second");
      assert.deepStrictEqual(asked, [1, 1, 1]);
    }).pipe(Effect.provide(pays), page({ wallets: [one.wallet], nodes: layer }));
  });

  it.effect("keeps the last one known when a node fails, and is said when none is known", () => {
    const one = wallet("one");
    let has: Effect.Effect<bigint, unknown> = Effect.fail("offline");
    const { asked, layer } = nodes(Effect.suspend(() => has));
    return Effect.gen(function* () {
      const app = yield* draw(WalletButton, { show: ["name", "balance"] });
      yield* connect(app, one);
      yield* app.press("0xf39F");
      assert.strictEqual(lineOf(app), "BalanceNot available");
      has = Effect.succeed(5n * ether);
      yield* after("15 seconds");
      assert.strictEqual(lineOf(app), "Balance5 ETH");
      has = Effect.fail("offline");
      yield* after("15 seconds");
      assert.strictEqual(lineOf(app), "Balance5 ETH");
      assert.lengthOf(asked, 3);
    }).pipe(page({ wallets: [one.wallet], nodes: layer }));
  });

  it.effect("is not read on a server, for a page of the app that shows it", () => {
    const { asked, layer } = nodes();
    return Effect.gen(function* () {
      const { html } = yield* HtmlServer.renderToHtml(Shop, {});
      assert.include(html, "Pay");
      assert.notInclude(html, "You have");
      assert.deepStrictEqual(asked, []);
    }).pipe(Effect.provide(Pay.toLayer(() => Effect.void)), page({ wallets: [], nodes: layer }));
  });

  it.effect("is read by a program once the page is seen, and listens no more after that", () => {
    const { asked, layer } = nodes(Effect.succeed(7n));
    const listeners = new Set<(isSeen: boolean) => void>();
    const becomes = (isSeen: boolean) =>
      Effect.andThen(
        Effect.sync(() => listeners.forEach((listener) => listener(isSeen))),
        turn,
      );
    const visibility = Layer.succeed(Query.Visibility)({
      get: () => false,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
    });
    return Effect.gen(function* () {
      const ofTheCache = listeners.size;
      const reads = yield* Effect.forkChild(
        WalletUi.GetBalance.get({ address: alice, chainId: 1 }),
      );
      yield* turn;
      yield* becomes(false);
      assert.deepStrictEqual(asked, []);
      yield* becomes(true);
      assert.strictEqual(yield* Fiber.join(reads), 7n);
      assert.strictEqual(listeners.size, ofTheCache);
    }).pipe(
      page({ wallets: [], nodes: layer }),
      Effect.provide(Query.layer().pipe(Layer.provideMerge(visibility))),
    );
  });

  it.effect("is one that cannot be read, however the transport of the app is broken", () => {
    const broken = [...faults.map(Effect.die), ...faults.map(Effect.fail), Effect.interrupt];
    return Effect.forEach(broken, (has) => {
      const one = wallet("one");
      return Effect.gen(function* () {
        const app = yield* draw(WalletButton, { show: ["name", "balance"] });
        yield* connect(app, one);
        yield* app.press("0xf39F");
        assert.strictEqual(lineOf(app), "BalanceNot available");
      }).pipe(page({ wallets: [one.wallet], nodes: nodes(has).layer }), Effect.scoped);
    });
  });

  it.effect("starts from the last one known, and is not read with nobody to see it", () => {
    const one = wallet("one");
    let has: Effect.Effect<bigint> = Effect.succeed(7n * ether);
    const { asked, layer } = nodes(Effect.suspend(() => has));
    return Effect.gen(function* () {
      const app = yield* draw(WalletButton, {});
      yield* connect(app, one);
      assert.deepStrictEqual(asked, []);
      yield* app.press("0xf39F");
      assert.strictEqual(lineOf(app), "Balance7 ETH");
      yield* app.press("Close");
      yield* after("1 minute");
      assert.deepStrictEqual(asked, [1]);
      yield* app.press("0xf39F");
      assert.deepStrictEqual(asked, [1, 1]);
      yield* app.press("Close");
      yield* after("5 seconds");
      has = Effect.never;
      yield* app.press("0xf39F");
      assert.strictEqual(lineOf(app), "Balance7 ETH", "before the node answers");
      assert.deepStrictEqual(asked, [1, 1, 1]);
    }).pipe(page({ wallets: [one.wallet], nodes: layer }));
  });

  it.effect("stays on a panel that closes as its wallet leaves", () => {
    const one = wallet("one");
    const { layer } = nodes(Effect.succeed(7n * ether));
    return Effect.gen(function* () {
      yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
      yield* turn;
      yield* one.yes;
      const app = yield* draw(WalletAccount, { titleId: "title" });
      yield* one.locks;
      assert.strictEqual(lineOf(app), "Balance7 ETH");
    }).pipe(page({ wallets: [one.wallet], nodes: layer }));
  });
});
