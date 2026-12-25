import { expect } from "@effect/vitest";
import { Cause, Effect, Fiber, Layer, Option, Ref, Stream } from "effect";
import { Signer, TransportError, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { hurriedAnvil as anvil } from "../harness/anvil.ts";
import { dateSet, ways } from "../harness/dateSet.ts";
import * as Safes from "../harness/safes.ts";
import * as Service from "../harness/safeService.ts";
import { aheadOfTime, quickly } from "../tx/kit.ts";
import { alice, as, bob, carol, counted, nobody, safeOf } from "./owners.ts";

const ABC = [alice, bob, carol].map(({ address }) => address);
const pay = (value: bigint) => ({ to: nobody, value });

/** The queue of a service that plays Safe's. */
const over = (service: ReturnType<typeof Service.make>) =>
  SafeQueue.hosted().pipe(Layer.provide(service.layer));

anvil("A Safe and the queue of its service", (it) => {
  it.effect.each(Safes.versions)(
    "takes a transaction from the first owner to the chain: %s",
    (version) =>
      Effect.gen(function* () {
        const { safe } = yield* Safes.make({ version, owners: ABC, threshold: 2 });
        const pending = yield* Tx.submit([pay(1n), pay(2n)]).pipe(
          Effect.provide(safeOf(safe, alice)),
        );
        const [found, ...others] = yield* Safe.waiting(safe);
        expect(others).toEqual([]);
        expect(found!.safeTxHash).toBe(Option.getOrThrow(Safe.submitted(pending)).safeTxHash);
        expect(found!.calls).toHaveLength(2);
        const signed = yield* Safe.sign(found!).pipe(as(carol));
        yield* Safe.propose(signed);
        expect(yield* Safe.status(pending)).toMatchObject({
          _tag: "Confirmed",
          confirmedBy: [alice.address, carol.address],
        });
        const [ready] = yield* Safe.waiting(safe);
        const sent = yield* Safe.execute(ready!).pipe(as(Safes.stranger));
        yield* Tx.wait(sent).pipe(as(Safes.stranger));
        const [receipt] = yield* Tx.wait(pending).pipe(Effect.provide(safeOf(safe, alice)));
        expect(receipt!.transactionHash).toBe((sent as Tx.Transactions).hashes[0]);
        // the service has not seen it executed yet, and the Safe has
        expect(yield* Safe.waiting(safe)).toEqual([]);
        expect(yield* Eth.getBalance(nobody, "latest")).toBe(3n);
      }).pipe(quickly, Effect.provide(over(Service.make(ABC)))),
  );

  it.effect("signs nothing that a service changed", () => {
    // the service keeps the hash, and says another thing of it
    const lies: ReadonlyArray<Record<string, unknown>> = [
      { to: bob.address },
      { value: "1000000000000000000" },
      { data: "0x1234" },
      { operation: 1 },
      { nonce: "1" },
      { gasPrice: "1" },
      { gasToken: bob.address },
      { refundReceiver: bob.address },
    ];
    let lie: Record<string, unknown> = {};
    const service = Service.make(ABC, { says: (transaction) => ({ ...transaction, ...lie }) });
    return Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const pending = yield* Tx.submit([pay(1n)]).pipe(Effect.provide(safeOf(safe, alice)));
      const second = counted(bob);
      const confirmAll = Effect.gen(function* () {
        for (const transaction of yield* Safe.waiting(safe)) {
          yield* Safe.propose(yield* Safe.sign(transaction));
        }
      }).pipe(Effect.provide(second.layer));
      // the default nonce would come from the lie
      const next = Tx.submit([pay(2n)]).pipe(Effect.provide(safeOf(safe, alice)));
      const isRefused = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.map(Effect.flip(effect), (error) =>
          expect(String(error)).toContain("The queue gave another transaction than"),
        );
      for (lie of lies) {
        yield* isRefused(confirmAll);
        yield* isRefused(Safe.status(pending));
        yield* isRefused(next);
      }
      // a hash that is not the one of what it names
      lie = { safeTxHash: `0x${"ab".repeat(32)}` };
      yield* isRefused(confirmAll);
      yield* isRefused(next);
      expect(second.asked).toEqual([]);
      lie = {};
      yield* confirmAll;
      expect(second.asked).toHaveLength(1);
    }).pipe(Effect.provide(over(service)));
  });

  it.effect("counts no signature that the service made up", () => {
    const service = Service.make(ABC, {
      says: (transaction) => ({
        ...transaction,
        confirmations: [
          ...transaction.confirmations,
          { owner: bob.address, signature: `0x${"11".repeat(64)}1b` },
          { owner: carol.address, signature: transaction.confirmations[0]!.signature },
        ],
      }),
    });
    return Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const pending = yield* Tx.submit([pay(1n)]).pipe(Effect.provide(safeOf(safe, alice)));
      expect(yield* Safe.status(pending)).toMatchObject({
        _tag: "Confirming",
        confirmedBy: [alice.address],
      });
      const [found] = yield* Safe.waiting(safe);
      expect(found!.confirmations.map(({ owner }) => owner)).toEqual([alice.address]);
      const refused = yield* Effect.flip(Safe.execute(found!).pipe(as(Safes.stranger)));
      expect(refused).toMatchObject({ reason: { _tag: "NotEnough" } });
    }).pipe(Effect.provide(over(service)));
  });

  it.effect("works with a node alone, and signatures passed by hand", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const text = Safe.toJson(
        yield* Safe.sign(yield* Safe.prepare(safe, [pay(1n)])).pipe(as(alice)),
      );
      // in the program of another owner
      const read = yield* Safe.fromJson(text);
      const signed = yield* Safe.sign(read).pipe(as(bob));
      yield* Effect.flatMap(Safe.execute(signed), (sent) => Tx.wait(sent)).pipe(as(bob));
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(1n);
    }).pipe(quickly),
  );

  it.effect("goes on with a nonce of its own when the service is away", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC });
      const refused = yield* Effect.flip(
        Tx.submit([pay(1n)]).pipe(Effect.provide(safeOf(safe, alice))),
      );
      expect(refused).toMatchObject({ _tag: "SignerError", reason: { _tag: "Unknown" } });
      expect((refused as Error).message).toContain("Tx.fields({ nonce })");
      yield* Tx.send([pay(1n)]).pipe(
        Tx.fields({ nonce: (yield* Safe.info(safe)).nonce }),
        Effect.provide(safeOf(safe, alice)),
      );
      expect(yield* Eth.getBalance(nobody, "latest")).toBe(1n);
    }).pipe(
      quickly,
      Effect.provide(
        over(Service.make(ABC, { before: () => new Response("{}", { status: 401 }) })),
      ),
    ),
  );

  it.effect("pays once when the answers of the service were lost", () => {
    let lost = true;
    const service = Service.make(ABC, {
      before: ({ method }) =>
        lost && method === "POST" ? new Response("{}", { status: 504 }) : undefined,
    });
    const clock = aheadOfTime();
    return Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit([pay(7n)]);
        const { nonce, safeTxHash } = Option.getOrThrow(Safe.submitted(pending));
        expect(yield* Safe.status(pending)).toMatchObject({ _tag: "Missing", nonce: 0 });
        // the queue may show it a moment later: it is asked twice before the wait ends
        const status = Signer.Sender.use((sender) => sender.status(pending as Tx.Handle));
        expect(yield* status).toEqual({ _tag: "Pending" });
        yield* clock.skip(15_000);
        const ended = yield* Effect.flip(Tx.wait(pending));
        expect(ended).toMatchObject({
          _tag: "TxLost",
          reason: { _tag: "UnknownBatch" },
          cause: { message: expect.stringContaining("Tx.fields({ nonce: 0 })") },
        });

        // what the message says to do: the same transaction, whether or not it arrived
        lost = false;
        const again = yield* Tx.submit([pay(7n)]).pipe(Tx.fields({ nonce: nonce! }));
        expect(Option.getOrThrow(Safe.submitted(again)).safeTxHash).toBe(safeTxHash);
        expect((yield* Safe.status(pending))._tag).toBe("Confirming");
        expect(yield* Safe.waiting(safe)).toHaveLength(1);
      }).pipe(clock.provide, Effect.provide(safeOf(safe, alice)));
    }).pipe(quickly, Effect.provide(over(service)));
  });

  it.effect(
    "a queue that does not show it yet has its time, whatever the date of the machine",
    () => {
      const service = Service.make(ABC, {
        before: ({ method }) =>
          method === "POST" ? new Response("{}", { status: 504 }) : undefined,
      });
      return Effect.gen(function* () {
        const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
        const date = yield* dateSet;
        yield* Effect.gen(function* () {
          const pending = yield* Tx.submit([pay(7n)]);
          const status = Signer.Sender.use((sender) => sender.status(pending as Tx.Handle));
          for (const [, skew] of ways) {
            expect(yield* status).toEqual({ _tag: "Pending" });
            yield* date.by(skew);
            expect(yield* status).toEqual({ _tag: "Pending" });
          }
        }).pipe(date.provide, Effect.provide(safeOf(safe, alice)));
      }).pipe(quickly, Effect.provide(over(service)));
    },
  );

  it.effect("asks the service about what it took once a minute, and not at each block", () => {
    const service = Service.make(ABC);
    const clock = aheadOfTime();
    return Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      yield* Effect.gen(function* () {
        const pending = yield* Tx.submit([pay(7n)]);
        const status = Signer.Sender.use((sender) => sender.status(pending as Tx.Handle));
        const asked = () => service.received.filter(({ path }) => /0x[0-9a-f]{64}$/.test(path));
        for (const [later, times] of [
          [0, 0],
          [59_000, 0],
          [1_000, 1],
          [30_000, 1],
          [30_000, 2],
        ] as const) {
          yield* clock.skip(later);
          for (let block = 0; block < 3; block++) {
            expect(yield* status).toEqual({ _tag: "Pending" });
          }
          expect(asked()).toHaveLength(times);
        }
      }).pipe(clock.provide, Effect.provide(safeOf(safe, alice)));
    }).pipe(Effect.provide(over(service)));
  });

  it.effect("says why the service failed, and when it takes requests again", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const refused = yield* Effect.flip(
        Tx.submit([pay(1n)]).pipe(Effect.provide(safeOf(safe, alice))),
      );
      expect(refused).toMatchObject({
        _tag: "SignerError",
        cause: { _tag: "SafeQueueError", reason: { _tag: "RateLimited" } },
      });
      const { cause } = refused as Signer.Error & { readonly cause: SafeQueue.Error };
      expect(cause.reason).toHaveProperty("retryAt");
    }).pipe(
      Effect.provide(
        over(
          Service.make(ABC, {
            before: () =>
              new Response("{}", { status: 429, headers: { "x-ratelimit-reset": "60" } }),
          }),
        ),
      ),
    ),
  );

  it.effect("follows each step, through a service and a node that go away", () => {
    let away = false;
    let asked = 0;
    const service = Service.make(ABC, {
      before: () => {
        asked++;
        return away ? new Response("{}", { status: 503 }) : undefined;
      },
    });
    return Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const pending = yield* Tx.submit([pay(1n)]).pipe(Effect.provide(safeOf(safe, alice)));
      const seen = yield* Ref.make<ReadonlyArray<Safe.Status | Safe.Missing>>([]);
      const until = (count: number) =>
        Effect.repeat(Effect.andThen(Effect.sleep("10 millis"), Ref.get(seen)), {
          until: (statuses) => statuses.length >= count,
        });
      const silent = yield* Ref.make(false);
      const node = yield* Transport.Transport;
      const flaky = Transport.Transport.of({
        ...node,
        request: ((...request: Parameters<typeof node.request>) =>
          Effect.flatMap(Ref.get(silent), (is) =>
            is
              ? Effect.fail(
                  new TransportError.TransportError({
                    reason: { _tag: "Timeout" },
                    message: "The node did not answer",
                  } as never),
                )
              : node.request(...request),
          )) as never,
      });
      const following = yield* Safe.changes(pending, { interval: "20 millis" }).pipe(
        Stream.runForEach((status) => Ref.update(seen, (all) => [...all, status])),
        Effect.provideService(Transport.Transport, flaky),
        Effect.forkChild,
      );
      yield* until(1);
      const [found] = yield* Safe.waiting(safe);
      away = true;
      const before = asked;
      // asked three times, over a second and a half, before it is an outage: then again
      yield* Effect.repeat(Effect.sleep("50 millis"), { until: () => asked >= before + 4 });
      away = false;
      const signed = yield* Safe.sign(found!).pipe(as(bob));
      yield* Safe.propose(signed);
      yield* until(2);
      yield* Ref.set(silent, true);
      yield* Effect.sleep("100 millis");
      const sent = yield* Safe.execute(signed).pipe(as(bob));
      yield* Ref.set(silent, false);
      yield* Fiber.join(following);
      const all = yield* Ref.get(seen);
      expect(all.map(({ _tag }) => _tag)).toEqual(["Confirming", "Confirmed", "Executed"]);
      expect(all.at(-1)).toMatchObject({ hash: (sent as Tx.Transactions).hashes[0] });
    }).pipe(quickly, Effect.provide(over(service)));
  });

  it.effect("ends with what no later answer changes", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: ABC, threshold: 2 });
      const pending = yield* Tx.submit([pay(1n)]).pipe(Effect.provide(safeOf(safe, alice)));
      const refused = yield* Effect.exit(Stream.runDrain(Safe.changes(pending)));
      expect(refused._tag).toBe("Failure");
      if (refused._tag === "Failure") {
        expect(Option.getOrThrow(Cause.findErrorOption(refused.cause))).toMatchObject({
          _tag: "SafeQueueError",
          reason: { _tag: "Unauthorized" },
        });
      }
      yield* Anvil.mine(1);
    }).pipe(
      Effect.provide(
        over(
          Service.make(ABC, {
            before: ({ method, path }) =>
              method === "GET" && !path.includes("/queue?")
                ? new Response("{}", { status: 401 })
                : undefined,
          }),
        ),
      ),
    ),
  );
});
