// @vitest-environment happy-dom
/** What the wallet can do, as it says it and as its person reads it. */
import { afterEach, assert, describe, it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { Connection } from "@ethect/core";
import type { Capability } from "../src/internal/data.ts";
import { WalletAccount } from "../src/WalletAccount.ts";
import * as WalletUi from "../src/WalletUi.ts";
import { alice, page, turn, wallet } from "./app.ts";
import { draw } from "./drawn.ts";

afterEach(() => {
  document.body.replaceChildren();
});

/** Every answer that the panel is given for the account of a wallet, on a network. */
const said = Effect.fnUntraced(function* (chainId = 1) {
  const ui = yield* WalletUi.WalletUi;
  const all: Array<ReadonlyArray<Capability>> = [];
  yield* Effect.forkScoped(
    Stream.runForEach(ui.capabilities(alice, chainId), ({ can }) =>
      Effect.sync(() => void all.push(can)),
    ),
  );
  yield* turn;
  return all;
});

/** A page connected to a wallet that answers this, or does not. */
const over = (capabilities?: () => Promise<unknown>) => {
  const one = wallet("one", capabilities === undefined ? {} : { capabilities });
  const connected = Effect.gen(function* () {
    yield* WalletUi.WalletUi.use((ui) => ui.pick("one"));
    yield* turn;
    yield* one.yes;
  });
  return { ...one, connected, page: page({ wallets: [one.wallet] }) };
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
      const opened = Effect.scoped(draw(WalletAccount, {}));
      yield* opened;
      yield* opened;
      assert.lengthOf(asked, 1);
      // nobody looks at it any more, and it is said the next time
      asked[0]!({ "0x1": { atomic: { status: "supported" } } });
      yield* turn;
      assert.deepStrictEqual(yield* said(), [["atomic"]]);
      assert.lengthOf(asked, 2);
    }).pipe(one.page);
  });
});

describe("what a wallet can do", () => {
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

  it.effect("is not asked of a page with no wallet", () => {
    const one = over(() => Promise.resolve({ "0x1": { atomic: { status: "supported" } } }));
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* said(), []);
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
    });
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
