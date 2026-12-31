import { assert, expectTypeOf } from "@effect/vitest";
import { Context, Deferred, Effect, Exit, Fiber, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Signer, Transport, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { alice, nobody } from "../safe/owners.ts";
import { Alice, carol } from "../signer/local/kit.ts";
import { quickly } from "./kit.ts";

const key = "invoice-7";
const Stored = Layer.provideMerge(Tx.Once.stored, KeyValueStore.layerMemory);
const kept = KeyValueStore.KeyValueStore.use((store) => store.get(key));

/** What a page shows, as a service of the program. */
class Shown extends Context.Service<Shown, Array<Tx.Pending>>()("Shown") {}
const show = (sent: Tx.Pending) => Shown.use((shown) => Effect.sync(() => shown.push(sent)));
const Page = Layer.sync(Shown)(() => []);

hurriedAnvil("onSent of Tx.sendOnce", (it) => {
  const pay = (options?: Partial<Tx.SendOnceOptions<Shown | KeyValueStore.KeyValueStore>>) =>
    Tx.sendOnce({ to: carol.address, value: 7n }, { key, onSent: show, ...options }).pipe(quickly);

  it.effect(
    "has the hash before the block, under the key already, and once more when asked again",
    () =>
      Effect.gen(function* () {
        yield* Chain.automine(false);
        const shown = yield* Shown;
        const running = yield* Effect.forkChild(
          pay({ onSent: (sent) => Effect.andThen(Effect.orDie(written), show(sent)) }),
        );
        while (shown.length === 0) yield* Effect.sleep("5 millis");
        const [first] = shown;
        if (first?._tag !== "Transactions") return assert.fail(String(first?._tag));
        assert.strictEqual(yield* Eth.getTransactionReceipt(first.hashes[0]!), null);
        yield* Fiber.interrupt(running);

        // the program starts again: it is there, and is shown again before its receipt
        const again = yield* Effect.forkChild(pay());
        while (shown.length === 1) yield* Effect.sleep("5 millis");
        yield* Chain.automine(true);
        yield* Chain.mine();
        const receipt = yield* Fiber.join(again);
        assert.deepStrictEqual(
          shown.map((sent) => sent._tag === "Transactions" && sent.hashes),
          [[receipt.transactionHash], [receipt.transactionHash]],
        );
        assert.strictEqual((yield* pay()).transactionHash, receipt.transactionHash);
        assert.strictEqual(shown.length, 3);
      }).pipe(Effect.provide([Alice, Stored, Page])),
  );

  /** It is there by then: a page that closes now finds it again. */
  const written = Effect.map(kept, (text) => assert.include(text, '"_tag":"Sent"'));

  it.effect("one that dies, or never ends, costs no payment: the next call has the receipt", () =>
    Effect.gen(function* () {
      const before = yield* Eth.getBalance(carol.address);
      const died = yield* Effect.exit(pay({ onSent: () => Effect.die("no table") }));
      assert.isTrue(Exit.hasDies(died));
      const lost = yield* Effect.flip(pay({ onSent: () => Effect.never, timeout: "2 seconds" }));
      if (lost._tag !== "TxLost") return assert.fail(`${lost._tag}: ${lost.message}`);
      assert.strictEqual(lost.reason._tag, "TimedOut");
      assert.strictEqual(lost.pending?._tag, "Transactions");
      yield* pay();
      assert.strictEqual(yield* Eth.getBalance(carol.address), before + 7n);
    }).pipe(Effect.provide([Alice, Stored, Page])),
  );

  it.effect("a batch its wallet did not answer for is not said to be sent, until it says yes", () =>
    Effect.gen(function* () {
      const shown = yield* Shown;
      const yes = yield* Deferred.make<boolean>();
      const { provider } = yield* TestWallet.make({
        accounts: [alice.address],
        permitted: true,
        atomic: "supported",
        approve: () => Deferred.await(yes),
      });
      const both = Tx.sendOnce(
        [
          { to: nobody, value: 3n },
          { to: nobody, value: 4n },
        ],
        { key, onSent: show, timeout: "2 seconds" },
      ).pipe(quickly, Effect.provide(Signer.wallet(provider)));
      assert.strictEqual((yield* Effect.flip(both))._tag, "TxLost");
      // what was asked is under the key, and the wallet has it not
      assert.include(yield* kept, '"_tag":"Asked"');
      assert.strictEqual((yield* Effect.flip(both))._tag, "TxLost");
      assert.deepStrictEqual(shown, []);

      yield* Deferred.succeed(yes, true);
      while (!(yield* kept)?.includes('"_tag":"Sent"')) yield* Effect.sleep("5 millis");
      yield* both;
      assert.deepStrictEqual(
        shown.map(({ _tag }) => _tag),
        ["Handle"],
      );
      assert.strictEqual(yield* Eth.getBalance(nobody), 7n);
    }).pipe(Effect.scoped, Effect.provide([Stored, Page])),
  );

  it("says in its type what it needs, and may not fail", () => {
    const call = { to: nobody, value: 1n };
    const shown = Tx.sendOnce(call, { key, onSent: show });
    expectTypeOf<Effect.Services<typeof shown>>().toEqualTypeOf<
      Shown | Tx.Once | Signer.Sender | Transport.Transport
    >();
    // @ts-expect-error -- a failure of it would be read as one of the payment
    void Tx.sendOnce(call, { key, onSent: () => Effect.fail("no table") });
  });
});
