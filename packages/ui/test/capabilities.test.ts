// @vitest-environment happy-dom
/** What the wallet can do, as it says it and as its person reads it. */
import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import { Effect, Exit, Layer, Option, Schema, Scope, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { TestClock } from "effect/testing";
import { Query } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { Connection } from "@ethect/core";
import type { Capability } from "../src/internal/data.ts";
import { WalletAccount } from "../src/WalletAccount.ts";
import { WalletButton } from "../src/WalletButton.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { alice, app, bob, faults, page, reaches, sees, turn, wallet } from "./app.ts";
import { draw } from "./drawn.ts";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** Every answer that is shown for the account of a wallet, on a network, from now on. */
const said = Effect.fnUntraced(function* (chainId = 1, wallet = "one") {
  const all: Array<ReadonlyArray<Capability>> = [];
  yield* WalletUi.GetCapabilities.changes({ wallet, address: alice, chainId }).pipe(
    Stream.map(AsyncResult.value),
    Stream.filter(Option.isSome),
    Stream.map(({ value }) => value),
    Stream.changes,
    Stream.runForEach((can) => Effect.sync(() => void all.push(can))),
    Effect.forkScoped,
  );
  yield* turn;
  return all;
});

/** The person connects a wallet. */
const connects = (one: ReturnType<typeof wallet>) =>
  Effect.gen(function* () {
    yield* WalletUi.WalletUi.use((ui) => ui.pick(one.wallet.id));
    yield* turn;
    yield* one.yes;
  });

/** What the button does with the panel of the account, as its person opens it and closes it. */
const panelOf = (app: { readonly press: (name: string) => Effect.Effect<void> }) => ({
  opens: app.press("0xf39F"),
  closes: app
    .press("Close")
    .pipe(Effect.andThen(TestClock.adjust("1 second")), Effect.andThen(turn)),
});

const several = { "0x1": { atomic: { status: "supported" } } };
const listed = (app: { readonly find: (css: string) => Element | null }) =>
  app.find('[role="list"]')?.textContent;

/** A page connected to a wallet that answers this, or does not. */
const over = (capabilities?: () => Promise<unknown>) => {
  const one = wallet("one", capabilities === undefined ? {} : { capabilities });
  const inPage = page({ wallets: [one.wallet] });
  return {
    ...one,
    connected: connects(one),
    page: <A, E, R>(program: Effect.Effect<A, E, R>) =>
      program.pipe(Effect.provide(Query.layer()), inPage),
  };
};

describe("the person of a wallet", () => {
  it.effect(
    "is not asked for a password, by a wallet that locked itself and did not say it",
    () => {
      let asked = 0;
      const one = over(() => {
        asked++;
        return new Promise(() => {}); // the window for the password is open
      });
      return Effect.gen(function* () {
        yield* one.connected;
        yield* one.isLocked;
        const app = yield* draw(WalletAccount, {});
        assert.include(app.text(), "0xf39F…2266");
        assert.strictEqual(asked, 0);
      }).pipe(one.page);
    },
  );

  it.effect("is asked nothing more, by a wallet that has not answered yet", () => {
    const asked: Array<(answer: unknown) => void> = [];
    const one = over(() => new Promise((resolve) => asked.push(resolve)));
    return Effect.gen(function* () {
      yield* one.connected;
      const app = yield* draw(WalletButton, {});
      const { closes, opens } = panelOf(app);
      yield* opens;
      yield* closes;
      yield* opens;
      yield* closes;
      assert.lengthOf(asked, 1);
      // nobody looks at it any more, and it is said the next time
      asked[0]!(several);
      yield* turn;
      yield* opens;
      assert.strictEqual(listed(app), "One approval for several steps");
      assert.lengthOf(asked, 2);
    }).pipe(one.page);
  });

  it.effect("is asked nothing more, by whatever else waits for that answer", () => {
    const asked: Array<(answer: unknown) => void> = [];
    const one = over(() => new Promise((resolve) => asked.push(resolve)));
    return Effect.gen(function* () {
      yield* one.connected;
      const parts = [yield* draw(WalletAccount, {}), yield* draw(WalletAccount, {})];
      const program = yield* said();
      yield* WalletUi.GetCapabilities.invalidate();
      yield* turn;
      assert.lengthOf(asked, 1);
      // another network or account is another question, and the first one still waits as they are back
      yield* one.goes(8453);
      yield* one.goes(1);
      assert.lengthOf(asked, 2);
      yield* one.has([bob]);
      yield* one.has([alice]);
      assert.lengthOf(asked, 3);
      asked[0]!(several);
      yield* turn;
      assert.deepStrictEqual(parts.map(listed), [
        "One approval for several steps",
        "One approval for several steps",
      ]);
      assert.deepStrictEqual(program, [["atomic"]]);
    }).pipe(one.page);
  });

  it.effect("is asked again by a wallet that is connected again before it answered", () => {
    const asked: Array<(answer: unknown) => void> = [];
    const one = over(() => new Promise((resolve) => asked.push(resolve)));
    return Effect.gen(function* () {
      yield* one.connected;
      const account = yield* draw(WalletAccount, {});
      assert.lengthOf(asked, 1);
      yield* Effect.forkScoped(Connection.connect(one.wallet));
      yield* turn;
      yield* one.yes;
      assert.lengthOf(asked, 2);
      asked[1]!(several);
      yield* turn;
      assert.strictEqual(listed(account), "One approval for several steps");
    }).pipe(one.page);
  });

  it.effect("is asked nothing once the interface is gone", () => {
    const asked: Array<string> = [];
    const one = wallet("one");
    let answer: (accounts: unknown) => void;
    const slow = Effect.map(one.wallet.provider, (provider) => ({
      ...provider,
      request: (request: Parameters<typeof provider.request>[0]) => {
        if (request.method === "eth_requestAccounts") return provider.request(request);
        if (request.method === "eth_chainId") return provider.request(request);
        asked.push(request.method);
        return new Promise((resolve) => (answer = resolve));
      },
    }));
    return Effect.gen(function* () {
      const scope = yield* Scope.make();
      const ui = yield* Layer.buildWithScope(WalletUi.layer(), scope);
      yield* Effect.gen(function* () {
        yield* connects(one);
        yield* said();
      }).pipe(Effect.provide(ui));
      assert.deepStrictEqual(asked, ["eth_accounts"]);
      yield* Scope.close(scope, Exit.void);
      answer([alice]);
      yield* turn;
      assert.deepStrictEqual(asked, ["eth_accounts"]);
    }).pipe(
      Effect.provide(Query.layer()),
      Effect.provide(app({ wallets: [{ ...one.wallet, provider: slow }] })),
    );
  });

  it.effect("is asked nothing once the connection of the app is gone", () => {
    let asked = 0;
    const one = wallet("one", { capabilities: () => Promise.resolve(++asked) });
    return Effect.gen(function* () {
      const scope = yield* Scope.make();
      const given = yield* Layer.buildWithScope(app({ wallets: [one.wallet] }), scope);
      // the one of an app may give another object each time, for the same connection
      const again = Layer.effect(
        Connection.Connection,
        Connection.Connection.useSync((connection) => ({
          ...connection,
          openSession: Effect.map(connection.openSession, (session) => ({ ...session })),
        })),
      );
      const ui = yield* Layer.build(Layer.provideMerge(WalletUi.layer(), again)).pipe(
        Effect.provide(given),
      );
      yield* Effect.provide(connects(one), ui);
      yield* Scope.close(scope, Exit.void);
      const failure = yield* WalletUi.GetCapabilities.get({
        wallet: "one",
        address: alice,
        chainId: 1,
      }).pipe(Effect.flip, Effect.provide(ui));
      assert.strictEqual(failure.message, "The connection of the app is gone");
      assert.strictEqual(asked, 0);
    }).pipe(Effect.provide(Query.layer()));
  });

  it.effect("is asked nothing more, as they are back on the page or on the network", () => {
    let asked = 0;
    const one = over(() => {
      asked++;
      return Promise.resolve(several);
    });
    return Effect.gen(function* () {
      yield* one.connected;
      const app = yield* draw(WalletAccount, {});
      yield* sees("hidden");
      yield* TestClock.adjust("1 hour");
      yield* sees("visible");
      yield* reaches(false);
      yield* TestClock.adjust("1 hour");
      yield* reaches(true);
      assert.strictEqual(listed(app), "One approval for several steps");
      assert.strictEqual(asked, 1);
    }).pipe(one.page);
  });

  it.effect("is asked again by a wallet that they left with no answer", () => {
    let asked = 0;
    const one = over(() => {
      asked++;
      return new Promise(() => {});
    });
    return Effect.gen(function* () {
      yield* one.connected;
      const { closes, opens } = panelOf(yield* draw(WalletButton, {}));
      yield* opens;
      yield* closes;
      yield* Connection.Connection.use((connection) => connection.disconnect);
      yield* turn;
      yield* one.connected;
      assert.strictEqual(asked, 1);
      yield* opens;
      assert.strictEqual(asked, 2);
    }).pipe(one.page);
  });
});

/** A part of a page of the app, that asks what the wallet of the last visit can do. */
const Able = Html.component({
  name: "Able",
  model: Schema.Null,
  message: Schema.Never,
  queries: {
    can: {
      query: WalletUi.GetCapabilities,
      args: () => ({ wallet: "one", address: alice, chainId: 1 }),
    },
  },
}).make({
  init: () => null,
  update: () => null,
  view: (h) =>
    h.p(
      AsyncResult.builder(h.queries.can)
        .onInitial(() => "Asked in the browser")
        .orElse(() => "Asked"),
    ),
});

describe("what a wallet can do", () => {
  it.effect("is not asked on a server, for a page of the app that shows it", () => {
    const one = over();
    return Effect.gen(function* () {
      const { html } = yield* HtmlServer.renderToHtml(Able, {});
      assert.include(html, "Asked in the browser");
    }).pipe(one.page);
  });

  it.effect("is what it says of the chain, when it says something else of every chain", () => {
    const one = over(() =>
      Promise.resolve({
        "0x0": { atomic: { status: "supported" } },
        "0x1": { atomic: { status: "unsupported" } },
      }),
    );
    return Effect.gen(function* () {
      yield* one.connected;
      assert.deepStrictEqual(yield* said(1), [[]]);
      assert.deepStrictEqual(yield* said(10), [["atomic"]]);
    }).pipe(one.page);
  });

  it.effect("is what it says of the chain, and of every chain", () => {
    const one = over(() =>
      Promise.resolve({
        "0x0": { auxiliaryFunds: { supported: true } },
        "0x1": { atomic: { status: "supported" }, paymasterService: { supported: true } },
        "0x2105": { atomic: { status: "ready" }, sessionKeys: { supported: true } },
      }),
    );
    return Effect.gen(function* () {
      yield* one.connected;
      assert.deepStrictEqual(yield* said(1), [["atomic", "paymasterService", "auxiliaryFunds"]]);
      assert.deepStrictEqual(yield* said(8453), [["atomic", "auxiliaryFunds"]]);
      assert.deepStrictEqual(yield* said(10), [["auxiliaryFunds"]]);
    }).pipe(one.page);
  });

  it.effect("has nothing that it says no to, or does not say clearly", () => {
    const one = over(() =>
      Promise.resolve({
        "0x1": {
          atomic: { status: "unsupported" },
          paymasterService: { supported: false },
          auxiliaryFunds: { supported: "yes" },
        },
        "0x2105": { atomic: { supported: true }, paymasterService: {} },
      }),
    );
    return Effect.gen(function* () {
      yield* one.connected;
      assert.deepStrictEqual([yield* said(1), yield* said(8453)], [[[]], [[]]]);
    }).pipe(one.page);
  });

  it.effect("is not said for a wallet that fails, or has no such method", () =>
    Effect.gen(function* () {
      const answers = [undefined, () => Promise.resolve("all of it"), () => Promise.resolve(null)];
      for (const answer of answers) {
        const one = over(answer);
        const all = yield* Effect.andThen(one.connected, said()).pipe(one.page, Effect.scoped);
        assert.deepStrictEqual(all, []);
      }
    }),
  );

  it.effect("fails with the reason, for a program that asks", () => {
    const one = over();
    const why = WalletUi.GetCapabilities.get({ wallet: "one", address: alice, chainId: 1 }).pipe(
      Effect.catchTag("WalletUiUnavailable", ({ message }) => Effect.succeed(message)),
    );
    return Effect.gen(function* () {
      assert.strictEqual(yield* why, "No wallet is connected");
      yield* one.connected;
      assert.strictEqual(yield* why, "The method does not exist");
      yield* one.isLocked;
      assert.strictEqual(yield* why, "The wallet is locked, or gives another account");
    }).pipe(one.page);
  });

  it.effect("is not asked of a page with no wallet, or with another one", () => {
    const one = over(() => Promise.resolve(several));
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* Effect.scoped(said()), []);
      yield* one.connected;
      assert.deepStrictEqual(yield* said(1, "two"), []);
      assert.deepStrictEqual(yield* said(1, "one"), [["atomic"]]);
    }).pipe(one.page);
  });

  it.effect("starts from the last answer, and has the one of now", () => {
    let answer: (said: unknown) => void;
    const one = over(() => new Promise((resolve) => (answer = resolve)));
    /** What is known before the wallet says this, and after. */
    const around = Effect.fnUntraced(function* (now: unknown) {
      const all = yield* said();
      const before = [...all];
      answer(now);
      yield* turn;
      return [before, all];
    }, Effect.scoped);
    return Effect.gen(function* () {
      yield* one.connected;
      const ready = yield* around({ "0x1": { atomic: { status: "ready" } } });
      assert.deepStrictEqual(ready, [[], [["atomic"]]]);
      const pays = yield* around({ "0x1": { paymasterService: { supported: true } } });
      assert.deepStrictEqual(pays, [[["atomic"]], [["atomic"], ["paymasterService"]]]);
      const broken = yield* around("The wallet is busy");
      assert.deepStrictEqual(broken, [[["paymasterService"]], [["paymasterService"]]]);
    }).pipe(one.page);
  });
});

it.effect(
  "the panel says it of the wallet that is there, not of another one with that account",
  () => {
    const one = wallet("one", { capabilities: () => Promise.resolve(several) });
    const two = wallet("two", { capabilities: () => new Promise(() => {}) });
    return Effect.gen(function* () {
      const app = yield* draw(WalletAccount, {});
      yield* connects(one);
      assert.strictEqual(listed(app), "One approval for several steps");
      yield* connects(two);
      assert.include(app.text(), "0xf39F…2266");
      assert.isUndefined(listed(app));
    }).pipe(page({ wallets: [one.wallet, two.wallet] }));
  },
);

it.effect("the panel stays, and says nothing of it, whatever the wallet fails with", () =>
  Effect.forEach(faults, (fault) => {
    const one = over(() => Promise.reject(fault));
    return Effect.gen(function* () {
      yield* one.connected;
      const app = yield* draw(WalletAccount, {});
      assert.include(app.text(), "0xf39F…2266");
      assert.isUndefined(listed(app));
    }).pipe(one.page, Effect.scoped);
  }),
);

it.effect("the panel says it once the wallet of the last visit is back", () => {
  const one = wallet("one", {
    isKnown: true,
    capabilities: () => Promise.resolve({ "0x1": { atomic: { status: "supported" } } }),
  });
  const initial = { _tag: "Reconnecting", wallet: "one", accounts: [alice], chainId: 1 } as const;
  return Effect.gen(function* () {
    const app = yield* draw(WalletAccount, {});
    assert.include(app.text(), "0xf39F…2266");
    assert.isNull(app.find('[role="list"]'));
    yield* Connection.Connection.use((connection) => connection.reconnect);
    yield* turn;
    assert.strictEqual(app.find('[role="list"]')?.textContent, "One approval for several steps");
  }).pipe(page({ wallets: [one.wallet], initial }));
});

it.effect("the panel says it under the name of the wallet, for the network that it is on", () => {
  const one = over(() =>
    Promise.resolve({
      "0x1": { atomic: { status: "supported" } },
      "0x2105": { paymasterService: { supported: true } },
    }),
  );
  return Effect.gen(function* () {
    yield* one.connected;
    const app = yield* draw(WalletAccount, {});
    const list = () => app.find('[role="list"]');
    assert.strictEqual(list()?.getAttribute("aria-label"), "What one can do");
    assert.strictEqual(list()?.textContent, "One approval for several steps");
    yield* one.goes(8453);
    assert.strictEqual(list()?.textContent, "Sites can pay the network fees");
    yield* one.goes(10);
    assert.isNull(list());
  }).pipe(one.page);
});
