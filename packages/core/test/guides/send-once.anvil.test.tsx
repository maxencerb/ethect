import { assert } from "@effect/vitest";
import { Effect, type Exit } from "effect";
import type { ComponentType } from "react";
import { Address, Erc20 } from "../../src/index.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { dapp, type Options, slowly } from "./dapp.ts";
import { eventually } from "./ethect.ts";

// The button of `guides/send-once`, taken from the page and rendered by React over a wallet of the test.
// Its server is in `send-once-server.anvil.test.ts`: here the node goes away for a while.

interface Page {
  readonly Checkout: ComponentType;
  readonly pay: (order: object) => Effect.Effect<string>;
  readonly run: (effect: Effect.Effect<string>) => Promise<Exit.Exit<string>>;
}

const SHOP = Address.makeUnsafe(`0x${"5c".repeat(20)}`);
const PRICE = 40n;
const LOOK = "This may be paid";

const FILES = ["app.ts", "pay.ts", "PayButton.tsx", "Checkout.tsx"];

const open = Effect.fnUntraced(function* ({
  patience = "2 minutes",
  ...options
}: Options & { readonly patience?: string } = {}) {
  const app = yield* dapp(options);
  const { alice, page, token } = app;
  const load = app.visit<Page>("guides/send-once", FILES, (code) =>
    code
      .replace(/0xA0b8\w{36}/, token)
      .replace("0x…", SHOP)
      .replace("40_000_000n", `${PRICE}n`)
      .replace("2 minutes", patience),
  );
  const show = Effect.gen(function* () {
    const { Checkout } = yield* load;
    yield* page.render(<Checkout />);
  });
  return {
    ...app,
    load,
    order: { id: "order-1042", token, shop: SHOP, price: PRICE },
    paid: Erc20(token).balanceOf(SHOP),
    first: Effect.gen(function* () {
      yield* show;
      yield* page.click("Test wallet");
      yield* page.shows(Address.checksum(alice));
    }),
    /** The page again, once the one before is gone. The wallet is still connected. */
    reload: Effect.gen(function* () {
      yield* page.leave;
      yield* show;
      yield* page.shows(Address.checksum(alice));
    }),
  };
});

const clicks = Effect.gen(function* () {
  const person = yield* slowly;
  const { first, load, order, page, paid, prompts, reload } = yield* open(person);
  yield* Effect.gen(function* () {
    yield* first;
    yield* page.click("Pay");
    yield* page.click("Pay");
    yield* person.asked;
    // a second tab, meanwhile
    const tab = yield* load;
    const other = tab.run(tab.pay(order));
    yield* person.say(true);
    yield* page.shows("Paid");
    const exit = yield* Effect.promise(() => other);
    assert.strictEqual(exit._tag === "Success" && exit.value, "Paid");
    yield* page.click("Pay");
    yield* page.shows("Paid");
  }).pipe(Effect.scoped);
  yield* reload;
  yield* page.click("Pay");
  yield* page.shows("Paid");
  assert.deepStrictEqual([yield* prompts, yield* paid], [1, PRICE]);
}).pipe(Effect.scoped);

/** The page is reloaded while the wallet asks, and the person answers after. */
const reloaded = (answer: boolean) =>
  Effect.gen(function* () {
    const person = yield* slowly;
    const { first, page, paid, prompts, reload } = yield* open(person);
    yield* Effect.gen(function* () {
      yield* first;
      yield* page.click("Pay");
      yield* person.asked;
    }).pipe(Effect.scoped);
    yield* reload;
    yield* page.click("Pay");
    yield* page.shows(LOOK);
    assert.strictEqual(yield* prompts, 1);
    yield* person.say(answer);
    if (answer) {
      yield* Effect.repeat(paid, { until: (now) => now === PRICE });
    } else {
      yield* page.click("It is not there");
      yield* eventually(() => !page.text().includes(LOOK));
      yield* page.click("Pay");
      // they say no again, and nothing is left under the key
      yield* eventually(() => !page.text().includes("Follow it"));
      assert.deepStrictEqual([yield* prompts, yield* paid], [2, 0n]);
    }
  }).pipe(Effect.scoped);

/** It was sent, and is in no block when the page is reloaded. */
const reloadedOnceSent = Effect.gen(function* () {
  const { first, page, paid, prompts, reload } = yield* open();
  yield* Chain.automine(false);
  yield* Effect.gen(function* () {
    yield* first;
    yield* page.click("Pay");
    yield* eventually(() => localStorage.getItem("order-1042")?.includes('"Sent"') === true);
  }).pipe(Effect.scoped);
  yield* reload;
  yield* page.click("Pay");
  yield* Chain.mine();
  yield* Chain.automine(true);
  yield* page.shows("Paid");
  assert.deepStrictEqual([yield* prompts, yield* paid], [1, PRICE]);
}).pipe(Effect.scoped);

/** Nobody answers in the wallet. They look, say that it is not there, and pay again. */
const silent = Effect.gen(function* () {
  const { first, page, prompts } = yield* open({
    silent: ["eth_sendTransaction"],
    patience: "300 millis",
  });
  yield* first;
  yield* page.click("Pay");
  yield* page.shows(LOOK);
  yield* page.click("Pay");
  yield* page.shows(LOOK);
  assert.strictEqual(yield* prompts, 1);
  yield* page.click("It is not there");
  yield* eventually(() => !page.text().includes(LOOK));
  yield* page.click("Pay");
  yield* page.shows(LOOK);
  assert.strictEqual(yield* prompts, 2);
}).pipe(Effect.scoped);

/** The node of the page goes away once it is sent. */
const away = Effect.gen(function* () {
  let cut: Effect.Effect<void> = Effect.void;
  const { first, page, paid, prompts, up } = yield* open({
    sends: async (send) => {
      const hash = await send();
      Effect.runSync(cut);
      return hash;
    },
  });
  yield* first;
  cut = up(false);
  yield* page.click("Pay");
  yield* page.shows("On its way");
  yield* up(true);
  yield* page.click("Pay");
  yield* page.shows("Paid");
  assert.deepStrictEqual([yield* prompts, yield* paid], [1, PRICE]);
}).pipe(Effect.scoped);

anvil("guides/send-once", (it) => {
  // One after the other: a file runs one page at a time.
  it.effect("the button: two clicks, two tabs, each reload, and a wallet that never answers", () =>
    Effect.gen(function* () {
      yield* clicks;
      yield* reloaded(true);
      yield* reloaded(false);
      yield* reloadedOnceSent;
      yield* silent;
      yield* away;
    }),
  );
});
