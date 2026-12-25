import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Address, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { funded, Mine, setup } from "../erc4337/kit.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { Alice, carol } from "../signer/local/kit.ts";
import { quickly } from "./kit.ts";

const key = "invoice-7";
const pay = Tx.sendOnce({ to: carol.address, value: 7n }, { key }).pipe(quickly);
const Stored = Layer.provideMerge(Tx.Once.stored, KeyValueStore.layerMemory);

/** What is under the key once something was sent. */
const sent = Effect.gen(function* () {
  const store = yield* KeyValueStore.KeyValueStore;
  let text: string | undefined;
  const look = Effect.map(store.get(key), (there) => void (text = there));
  yield* Effect.repeat(Effect.andThen(Effect.sleep("5 millis"), look), {
    until: () => text?.includes('"Sent"') === true,
  });
});

anvil("Tx.sendOnce", (it) => {
  it.effect("the money moves once: many clicks, then a page that knows only the store", () =>
    Effect.gen(function* () {
      const before = yield* Eth.getBalance(carol.address);
      const clicks = yield* Effect.all([pay, pay, pay], { concurrency: "unbounded" }).pipe(
        Effect.provide(Alice),
      );
      const reloaded = yield* Effect.provide(pay, Alice, { local: true });
      assert.deepStrictEqual(clicks, [reloaded, reloaded, reloaded]);
      assert.strictEqual(yield* Eth.getBalance(carol.address), before + 7n);

      // somebody looked, and wants to pay again
      yield* KeyValueStore.KeyValueStore.use((store) => store.remove(key));
      const again = yield* Effect.provide(pay, Alice);
      assert.notStrictEqual(again.transactionHash, reloaded.transactionHash);
      assert.strictEqual(yield* Eth.getBalance(carol.address), before + 14n);
    }).pipe(Effect.provide(Stored)),
  );

  it.effect("sped up by its owner: the next one finds what took its place, and pays nothing", () =>
    Effect.gen(function* () {
      const before = yield* Eth.getBalance(carol.address);
      yield* Chain.automine(false);
      // the page stops waiting, and has what was sent
      const waiting = yield* Effect.forkChild(Effect.flip(Effect.provide(pay, Alice)));
      yield* sent;
      yield* Fiber.interrupt(waiting);
      const late = yield* Effect.flip(
        Effect.provide(Tx.sendOnce({ to: carol.address, value: 8n }, { key }), Alice),
      );
      if (late._tag !== "TxUnsupported" || late.reason._tag !== "OtherCalls") {
        return assert.fail(`${late._tag}: ${late.message}`);
      }
      const faster = yield* Effect.provide(Tx.speedUp(late.reason.sent), Alice);
      yield* Chain.automine(true);
      yield* Chain.mine();

      const receipt = yield* Effect.provide(pay, Alice);
      if (faster._tag !== "Transactions") return assert.fail(faster._tag);
      assert.deepStrictEqual([receipt.transactionHash], [...faster.hashes]);
      assert.strictEqual(yield* Eth.getBalance(carol.address), before + 7n);
    }).pipe(Effect.provide(Stored)),
  );
});

/** A contract that reverts, or not, as a test says. */
const fickle = Address.makeUnsafe(`0x${"f1".repeat(20)}`);

anvil("Tx.sendOnce from a smart account", (it) => {
  it.effect(
    "its call reverts in a transaction that is a success: the key is free, and it pays",
    () =>
      Effect.gen(function* () {
        yield* setup;
        yield* Effect.gen(function* () {
          yield* funded;
          const pay = Tx.sendOnce({ to: fickle, value: 1n }, { key }).pipe(quickly);
          const first = yield* Effect.forkChild(Effect.flip(pay));
          yield* sent;
          yield* Anvil.setCode(fickle, "0x5f5ffd");
          yield* TestBundler.bundle;
          const reverted = yield* Fiber.join(first);
          assert.strictEqual(reverted._tag, "TxReverted");

          yield* Anvil.setCode(fickle, "0x");
          const before = yield* Eth.getBalance(fickle);
          const second = yield* Effect.forkChild(pay);
          yield* sent;
          yield* TestBundler.bundle;
          yield* Fiber.join(second);
          assert.strictEqual(yield* Eth.getBalance(fickle), before + 1n);
        }).pipe(Effect.provide(Mine()));
      }).pipe(Effect.provide(Layer.merge(TestBundler.layer({ manual: true }), Stored))),
  );
});
