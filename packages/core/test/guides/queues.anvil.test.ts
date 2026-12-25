import { assert } from "@effect/vitest";
import { Config, ConfigProvider, Effect, Layer, Redacted, Result } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Address, Tx } from "../../src/index.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { anvil } from "../harness/anvil.ts";
import * as Safes from "../harness/safes.ts";
import * as Service from "../harness/safeService.ts";
import { alice, as, bob, carol, nobody, safeOf } from "../safe/owners.ts";
import { quickly } from "../tx/kit.ts";

// Two queues of the page `reference/safe/queue`, as the page has them: a service of your own,
// asked with a header, and a queue over a store. The Safe is Safe's own contract, on the anvil of the
// harness. Safe's service is played in memory at the level of HTTP.

const ABC = [alice, bob, carol].map(({ address }) => address);

// --- "A service of your own" --------------------------------------------------------------------

const Guarded = Layer.unwrap(
  Effect.map(Config.Redacted("QUEUE_TOKEN"), (token) =>
    SafeQueue.at("https://safe.example.com/queue", {
      headers: { authorization: Redacted.make(`Bearer ${Redacted.value(token)}`) },
    }),
  ),
);

anvil("reference/safe/queue", (it) => {
  it.effect("asks a service of your own, with a header", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const url = "https://safe.example.com/queue";
      const asked = Effect.gen(function* () {
        const calls = [{ to: nobody, value: 1n }];
        yield* Safe.propose(yield* Safe.sign(yield* Safe.prepare(safe, calls)).pipe(as(alice)));
        assert.lengthOf(yield* Safe.waiting(safe), 1);
      });

      const plain = Service.make(ABC);
      yield* asked.pipe(Effect.provide(SafeQueue.at(url).pipe(Layer.provide(plain.layer))));
      const guarded = Service.make(ABC);
      yield* asked.pipe(
        Effect.provide(Guarded.pipe(Layer.provide(guarded.layer))),
        Effect.provideService(
          ConfigProvider.ConfigProvider,
          ConfigProvider.fromUnknown({ QUEUE_TOKEN: "a-token" }),
        ),
      );

      for (const [service, said] of [
        [plain, undefined],
        [guarded, "Bearer a-token"],
      ] as const) {
        assert.isAbove(service.received.length, 1);
        for (const { headers, path } of service.received) {
          assert.isTrue(path.startsWith(`${url}/api/v1/`), path);
          assert.strictEqual(headers["authorization"], said);
        }
      }
    }),
  );

  it.effect("sends from a Safe whose queue is a store of the program", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 3 });
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit({ to: nobody, value: 7n }).pipe(
          Effect.provide(safeOf(safe, alice)),
        );
        const [asked, ...others] = yield* Safe.waiting(safe);
        assert.deepStrictEqual(others, []);
        // two owners at the same moment: neither signature is lost
        yield* Effect.forEach(
          [bob, carol],
          (owner) => Effect.flatMap(Safe.sign(asked!).pipe(as(owner)), Safe.propose),
          { concurrency: "unbounded" },
        );
        const [signed] = yield* Safe.waiting(safe);
        assert.sameMembers(
          signed!.confirmations.map(({ owner }) => owner),
          ABC.map((owner) => Address.makeUnsafe(owner)),
        );
        yield* Safe.execute(signed!).pipe(as(bob));
        const [receipt] = yield* Tx.wait(pending).pipe(Effect.provide(safeOf(safe, alice)));
        assert.strictEqual(receipt!.status, "success");
        assert.deepStrictEqual(yield* Safe.waiting(safe), []);

        const queue = yield* SafeQueue.SafeQueue;
        const none = { safe, chainId: 31337, safeTxHash: `0x${"00".repeat(32)}` } as const;
        const missing = yield* Effect.result(queue.get(none));
        assert.isTrue(Result.isFailure(missing) && missing.failure.reason._tag === "NotFound");
      }).pipe(Effect.provide(SafeQueue.stored), Effect.provide(KeyValueStore.layerMemory));
    }).pipe(quickly),
  );
});
