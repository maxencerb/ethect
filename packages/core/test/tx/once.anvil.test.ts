import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import { Alice, carol } from "../signer/local/kit.ts";
import { quickly } from "./kit.ts";

const key = "invoice-7";
const pay = Tx.sendOnce({ to: carol.address, value: 7n }, { key }).pipe(quickly);
const Stored = Layer.provideMerge(Tx.Once.stored, KeyValueStore.layerMemory);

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
});
