import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { Connection, Eip1193, Transport, Wallets } from "../../src/index.ts";
import { Wallet } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import * as MockChain from "../harness/mockChain.ts";
import { ANNOUNCE, page, REQUEST } from "../wallets/page.ts";

const [alice] = TestSigner.accounts;

/** A wallet over a node that only says its chain. */
const wallet = TestWallet.make({ accounts: [alice], permitted: false }).pipe(
  Effect.provideService(Transport.Transport, MockChain.make({ chainId: 31337 }).transport),
);

const announced = Wallets.get.pipe(Effect.provide(Wallets.browser));

describe("TestWallet.announce", () => {
  it.effect("puts the wallet in the list of the page, and it connects as an installed one", () =>
    Effect.gen(function* () {
      yield* page;
      const mine = yield* wallet;
      yield* TestWallet.announce(mine, { id: "test.local", name: "Local wallet" });
      yield* Effect.gen(function* () {
        const [listed] = yield* Wallets.get;
        assert.include(listed, { id: "test.local", name: "Local wallet" });
        assert.match(listed!.icon!, /^data:image\/svg\+xml,/);
        assert.strictEqual(yield* listed!.provider, mine.provider);
        yield* Connection.connect(listed!);
        assert.deepStrictEqual(yield* Connection.get, {
          _tag: "Connected",
          wallet: "test.local",
          accounts: [alice],
          chainId: 31337,
        });
      }).pipe(Effect.provide(Connection.layer().pipe(Layer.provideMerge(Wallets.browser))));
    }),
  );

  it.effect("announces at once and at each request, until its scope closes", () =>
    Effect.gen(function* () {
      const window = yield* page;
      const details: Array<{ readonly info: Record<string, string>; readonly provider: unknown }> =
        [];
      window.addEventListener(ANNOUNCE, (event) => details.push((event as CustomEvent).detail));
      const mine = yield* wallet;
      yield* Effect.gen(function* () {
        yield* TestWallet.announce(mine);
        assert.lengthOf(details, 1);
        window.dispatchEvent(new Event(REQUEST));
        assert.lengthOf(details, 2);
        // the same session of the same wallet, as EIP-6963 writes it
        assert.strictEqual(details[0], details[1]);
        yield* TestWallet.announce(mine, { name: "Again" });
        assert.strictEqual(details[2]!.info["uuid"], details[0]!.info["uuid"]);
        const { info, provider } = details[0]!;
        assert.isTrue(Object.isFrozen(details[0]) && Object.isFrozen(info));
        assert.strictEqual(provider, mine.provider);
        assert.include(info, { rdns: "test.wallet", name: "Test wallet" });
        assert.match(
          info["uuid"]!,
          /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
      }).pipe(Effect.scoped);
      assert.strictEqual(window.listenerCount(REQUEST), 0);
      window.dispatchEvent(new Event(REQUEST));
      assert.lengthOf(details, 3);
      assert.deepStrictEqual(yield* announced, []);
    }),
  );

  it.effect("two wallets are two entries", () =>
    Effect.gen(function* () {
      const window = yield* page;
      const uuids = new Set<string>();
      window.addEventListener(ANNOUNCE, (event) =>
        uuids.add((event as CustomEvent).detail.info.uuid),
      );
      yield* TestWallet.announce(yield* wallet, { id: "test.one", name: "One" });
      yield* TestWallet.announce(yield* wallet, { id: "test.two", name: "Two" });
      assert.deepStrictEqual(
        (yield* announced).map(({ name }) => name),
        ["One", "Two"],
      );
      assert.strictEqual(uuids.size, 2);
    }),
  );

  it.effect("a user who takes their time does so on the clock of the test", () =>
    Effect.gen(function* () {
      const slow = yield* TestWallet.make({
        accounts: [alice],
        permitted: false,
        approve: () => Effect.as(Effect.sleep("3 seconds"), true),
      }).pipe(Effect.provideService(Transport.Transport, MockChain.make().transport));
      const answered = yield* Effect.forkChild(
        Wallet.requestAccounts().pipe(Effect.provide(Eip1193.layer(slow.provider))),
      );
      yield* TestClock.adjust("2 seconds");
      assert.isUndefined(answered.pollUnsafe());
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(yield* Fiber.join(answered), [alice]);
    }),
  );

  it.effect("does nothing where there is no page", () =>
    Effect.gen(function* () {
      assert.isUndefined((globalThis as { window?: unknown }).window);
      yield* TestWallet.announce(yield* wallet);
    }),
  );
});
