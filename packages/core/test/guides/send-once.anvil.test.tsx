import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert, vi } from "@effect/vitest";
import { Deferred, Effect, type Exit, Layer } from "effect";
import type { ComponentType } from "react";
import { Address, Call, Erc20, type Signer, Transport, type Tx } from "../../src/index.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { programs } from "../harness/page.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";
import { dapp, type Options } from "./dapp.ts";
import { eventually } from "./ethect.ts";

// The files of `guides/send-once`, taken from the page: the button, rendered by React over a wallet of
// the test, and the server, over a table of SQLite in a file.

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

/** A wallet whose person answers when the test says so. */
const slowly = Effect.gen(function* () {
  const asked = yield* Deferred.make<void>();
  const yes = yield* Deferred.make<boolean>();
  return {
    asked: Deferred.await(asked),
    say: (answer: boolean) => Deferred.succeed(yes, answer),
    approve: ({ method }: { readonly method: string }) =>
      method === "eth_sendTransaction"
        ? Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(yes))
        : Effect.succeed(true),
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

// --- the server ---------------------------------------------------------------------------------

interface Server {
  readonly payAll: (
    payouts: ReadonlyArray<{ id: string; to: Address.Address; value: bigint }>,
  ) => Effect.Effect<
    ReadonlyArray<string>,
    Tx.Lost,
    Tx.Once | Signer.Signer | Signer.Sender | Transport.Transport
  >;
  readonly Payments: Layer.Layer<Tx.Once>;
}

/** A process that stops for good at its step `at`: nothing runs after it, and no finalizer. */
const process = (at: number) => {
  const steps: Array<string> = [];
  let isDead = false;
  const gate = (step: string) =>
    Effect.suspend(() => {
      if (!isDead) steps.push(step);
      isDead ||= steps.length > at;
      return isDead ? Effect.never : Effect.void;
    });
  return {
    steps,
    isDead: () => isDead,
    /** `Effect.try` of the page, around each statement of its table. */
    statement: <A,>(run: () => A) =>
      gate("before a statement").pipe(
        Effect.andThen(Effect.try(run)),
        Effect.tap(() => gate("after a statement")),
      ),
    transport: Effect.updateService(Transport.Transport, (inner) =>
      Transport.Transport.of({
        request: (method, params) =>
          method === "eth_sendRawTransaction"
            ? Effect.andThen(gate("before it leaves"), inner.request(method, params)).pipe(
                Effect.tap(() => gate("after it left")),
              )
            : Effect.suspend(() => (isDead ? Effect.never : inner.request(method, params))),
      }),
    ),
  };
};

/** Starts the server on its table: again after a crash. */
const start = Effect.fnUntraced(function* (database: string, at = Number.POSITIVE_INFINITY) {
  vi.stubEnv("DATABASE", database);
  const one = process(at);
  const name = `statement${Math.random().toString(36).slice(2)}`;
  Object.assign(globalThis, { [name]: one.statement });
  const { payAll, Payments } = yield* programs<Server>(
    "guides/send-once",
    ["payments.ts", "payAll.ts"],
    undefined,
    {},
    (code) => code.replaceAll("Effect.try(", `(globalThis as any).${name}(`),
  );
  vi.unstubAllEnvs();
  // twins: the same person and the same amount, which one transaction could seem to pay
  const run = payAll([
    { id: "payout-1", to: SHOP, value: 7n },
    { id: "payout-2", to: SHOP, value: 7n },
  ]).pipe(quickly, Effect.provide(Layer.merge(Payments, Alice), { local: true }), one.transport);
  return { ...one, run };
});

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

  it.effect("the server, stopped at each of its steps: the next start pays the two once", () =>
    Effect.gen(function* () {
      const folder = yield* Effect.acquireRelease(
        Effect.promise(() => mkdtemp(join(tmpdir(), "send-once-"))),
        (path) => Effect.promise(() => rm(path, { recursive: true })),
      );
      const balance = Call.balance(SHOP);
      const met = new Set<string>();
      for (let at = 0; ; at++) {
        const database = join(folder, `${at}.db`);
        const before = yield* balance;
        const first = yield* start(database, at);
        const killed = yield* Effect.forkDetach(first.run);
        yield* eventually(() => first.isDead() || killed.pollUnsafe() !== undefined);
        if (!first.isDead()) break;
        met.add(first.steps.at(-1)!);

        const lines = yield* (yield* start(database)).run;
        const stopped = `stopped at ${at}, ${first.steps.at(-1)}`;
        assert.strictEqual((yield* balance) - before, 14n, stopped);
        assert.strictEqual(new Set(lines.map((line) => line.slice(-66))).size, 2, stopped);
        // and once more
        assert.sameMembers([...(yield* (yield* start(database)).run)], [...lines], stopped);
        assert.strictEqual((yield* balance) - before, 14n, stopped);
      }
      assert.sameMembers(
        [...met],
        ["before a statement", "after a statement", "before it leaves", "after it left"],
      );
    }).pipe(Effect.scoped),
  );
});
