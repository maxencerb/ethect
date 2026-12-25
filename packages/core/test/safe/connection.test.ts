/** What an app is connected to, by who the page around it is. */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Stream } from "effect";
import { TestClock } from "effect/testing";
import { Address, Connection, Wallets } from "../../src/index.ts";
import { make } from "../../src/safe/app/messages.ts";
import { SafeApp, wallets } from "../../src/safe/SafeApp.ts";
import { alice, gives, wallet as scripted } from "../signer/wallet/scripted.ts";
import { listed } from "../wallets/app.ts";
import { type Around, around, SITE, turn } from "./around.ts";

const safe = Address.makeUnsafe("0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe");
const info = {
  safeAddress: Address.checksum(safe),
  chainId: 1,
  version: null,
  owners: [Address.checksum(alice)],
  threshold: 1,
  nonce: 0,
  modules: null,
  guard: null,
  fallbackHandler: null,
  isReadOnly: false,
};

const extension = listed(
  "io.metamask",
  scripted({
    eth_accounts: gives([alice]),
    eth_requestAccounts: gives([alice]),
    eth_chainId: gives("0x1"),
  }),
);

/** The app, with this page around it, and a wallet of the browser beside. */
const app = (page: Around | undefined, initial?: Connection.State) =>
  Connection.layer(initial === undefined ? {} : { initial }).pipe(
    Layer.provideMerge(Wallets.all(wallets, Wallets.of([extension]))),
    Layer.provideMerge(Layer.effect(SafeApp)(make(page))),
  );

const remembered: Connection.State = {
  status: "reconnecting",
  wallet: "io.metamask",
  accounts: [alice],
  chainId: 1,
};
const toMetaMask = {
  status: "connected",
  wallet: "io.metamask",
  accounts: [alice],
  chainId: 1,
} as const;

/** Reconnects, and gives the state it ends in, with the time it took. */
const reconnected = Effect.gen(function* () {
  const opening = yield* Effect.forkChild(Connection.reconnect);
  for (let waited = 0; ; waited += 100) {
    yield* turn;
    if (opening.pollUnsafe() !== undefined) return [yield* Fiber.join(opening), waited] as const;
    yield* TestClock.adjust(100);
  }
});

describe("Connection.reconnect, with SafeApp.wallets", () => {
  it.effect("connects the Safe around the page, before the wallet that is remembered", () =>
    Effect.gen(function* () {
      const [state, waited] = yield* reconnected;
      assert.deepStrictEqual(state, {
        status: "connected",
        wallet: "safe",
        accounts: [safe],
        chainId: 1,
        host: true,
      });
      assert.strictEqual(waited, 0);
    }).pipe(Effect.provide(app(around(undefined, { getSafeInfo: () => info }), remembered))),
  );

  it.effect("waits for a page around that loads", () =>
    Effect.gen(function* () {
      let loaded = false;
      const page = around();
      const loading: Around = {
        ...page,
        post: (message, origin) => {
          page.post(message, origin);
          if (loaded) queueMicrotask(() => page.answer("getSafeInfo", info));
        },
      };
      yield* Effect.gen(function* () {
        const opening = yield* Effect.forkChild(Connection.reconnect);
        yield* turn;
        assert.deepStrictEqual(yield* Connection.get, { status: "connecting", wallet: "safe" });
        yield* TestClock.adjust("1 second");
        loaded = true;
        yield* TestClock.adjust("1 second");
        assert.strictEqual((yield* Fiber.join(opening)).status, "connected");
      }).pipe(Effect.provide(app(loading)));
    }),
  );

  const connected = {
    status: "connected",
    wallet: "safe",
    accounts: [safe],
    chainId: 1,
    host: true,
  } as const;

  /** Opens the app, and has the Safe answer this long after. Gives the states the page was shown. */
  const answering = Effect.fnUntraced(function* (page: Around, seconds: number) {
    const states: Array<string> = [];
    yield* Connection.changes.pipe(
      Stream.runForEach(({ status }) => Effect.sync(() => states.push(status))),
      Effect.forkChild,
    );
    const [state, waited] = yield* reconnected;
    assert.deepStrictEqual(state, { status: "disconnected" });
    assert.strictEqual(waited, 2_000);
    yield* TestClock.adjust((seconds - 2) * 1000);
    assert.deepStrictEqual(states, ["disconnected", "connecting", "disconnected"]);
    page.answer("getSafeInfo", info);
    yield* turn;
    // the one that says which Safe it is
    page.answer("getSafeInfo", info);
    yield* turn;
    return states;
  });

  for (const [says, site] of [
    ["names it", SITE],
    ["does not say who is around", undefined],
  ] as const) {
    for (const seconds of [5, 20]) {
      it.effect(
        `connects a Safe that answers after ${seconds} s, with no click, in a browser that ${says}`,
        () => {
          const page = around(site);
          return Effect.gen(function* () {
            const states = yield* answering(page, seconds);
            assert.deepStrictEqual(yield* Connection.get, connected);
            assert.deepStrictEqual(states.slice(3), ["connecting", "connected"]);
          }).pipe(Effect.provide(app(page)));
        },
      );

      it.effect(
        `leaves the wallet the user picked before a Safe answers, after ${seconds} s, in a browser that ${says}`,
        () => {
          const page = around(site);
          return Effect.gen(function* () {
            yield* reconnected;
            yield* Connection.connect(extension);
            yield* TestClock.adjust(seconds * 1000);
            page.answer("getSafeInfo", info);
            yield* turn;
            page.answer("getSafeInfo", info);
            yield* turn;
            assert.deepStrictEqual(yield* Connection.get, toMetaMask);
            // and it is there for a click
            assert.strictEqual((yield* Wallets.get)[0]?.id, "safe");
          }).pipe(Effect.provide(app(page)));
        },
      );

      it.effect(
        `leaves a Safe the user left before, when it answers after ${seconds} s, in a browser that ${says}`,
        () => {
          const page = around(site);
          return Effect.gen(function* () {
            yield* reconnected;
            yield* TestClock.adjust(seconds * 1000);
            page.answer("getSafeInfo", info);
            yield* turn;
            page.answer("getSafeInfo", info);
            yield* turn;
            assert.deepStrictEqual(yield* Connection.get, { status: "disconnected", left: "safe" });
          }).pipe(Effect.provide(app(page, { status: "disconnected", left: "safe" })));
        },
      );
    }
  }

  it.effect("leaves a Safe the user disconnected while it was not answering", () => {
    const page = around(SITE);
    return Effect.gen(function* () {
      yield* reconnected;
      yield* Connection.disconnect;
      page.answer("getSafeInfo", info);
      yield* turn;
      page.answer("getSafeInfo", info);
      yield* turn;
      assert.strictEqual((yield* Connection.get).status, "disconnected");
    }).pipe(Effect.provide(app(page)));
  });

  it.effect("keeps the wallet it went on with when the Safe answers later", () => {
    const page = around(SITE);
    return Effect.gen(function* () {
      const [state] = yield* reconnected;
      assert.deepStrictEqual(state, toMetaMask);
      yield* TestClock.adjust("5 seconds");
      page.answer("getSafeInfo", info);
      yield* turn;
      page.answer("getSafeInfo", info);
      yield* turn;
      assert.deepStrictEqual(yield* Connection.get, toMetaMask);
    }).pipe(Effect.provide(app(page, remembered)));
  });

  it.effect("connects the Safe of the last visit when it answers late", () => {
    const page = around(SITE);
    return Effect.gen(function* () {
      const [state] = yield* reconnected;
      assert.deepStrictEqual(state, { status: "disconnected" });
      yield* TestClock.adjust("20 seconds");
      page.answer("getSafeInfo", info);
      yield* turn;
      page.answer("getSafeInfo", info);
      yield* turn;
      assert.deepStrictEqual(yield* Connection.get, connected);
    }).pipe(
      Effect.provide(
        app(page, {
          status: "reconnecting",
          wallet: "safe",
          accounts: [safe],
          chainId: 1,
          host: true,
        }),
      ),
    );
  });

  it.effect("goes on with the wallet that is remembered in a frame that is no Safe", () =>
    Effect.gen(function* () {
      for (const [page, time] of [
        // the browser does not say who is around: the handshake has to be waited for
        [around(), 2_000],
        [around("https://other.example"), 0],
        [undefined, 0],
      ] as const) {
        const [state, waited] = yield* Effect.provide(reconnected, app(page, remembered));
        assert.deepStrictEqual(state, toMetaMask);
        assert.strictEqual(waited, time);
      }
    }),
  );

  it.effect(
    "ends disconnected there when nothing is remembered, with the other wallets listed",
    () =>
      Effect.gen(function* () {
        const [state] = yield* reconnected;
        assert.deepStrictEqual(state, { status: "disconnected" });
        assert.deepStrictEqual(
          (yield* Wallets.get).map(({ id }) => id),
          ["io.metamask"],
        );
      }).pipe(Effect.provide(app(around()))),
  );

  it.effect("connects a Safe that says no more than which one it is", () =>
    Effect.gen(function* () {
      const [state] = yield* reconnected;
      assert.deepInclude(state, { wallet: "safe", accounts: [safe], chainId: 1 });
    }).pipe(
      Effect.provide(
        app(around(SITE, { getSafeInfo: () => ({ safeAddress: info.safeAddress, chainId: 1 }) })),
      ),
    ),
  );

  it.effect("fails to connect a Safe that says nothing that can be read", () =>
    Effect.gen(function* () {
      const [wallet] = yield* Wallets.get;
      const error = yield* Effect.flip(wallet!.provider);
      assert.strictEqual(error.reason._tag, "Disconnected");
      assert.include(error.message, "Safe{Wallet} answered getSafeInfo in a shape");
    }).pipe(
      Effect.provide(app(around(SITE, { getSafeInfo: () => ({ ...info, chainId: "one" }) }))),
    ),
  );
});
