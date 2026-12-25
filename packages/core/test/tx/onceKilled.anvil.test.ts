import { assert } from "@effect/vitest";
import { Deferred, Effect, Fiber } from "effect";
import { type Call, Transport, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import { Batching, deployed } from "../delegation/kit.ts";
import { Alice, bob, carol } from "../signer/local/kit.ts";
import { eventually, quickly } from "./kit.ts";

// A server that pays with its own key, and is killed: at each write of its store and at each send,
// before and after it. The next one knows the store and nothing else. The money is counted on the
// chain, each time.

const key = "payout-7";
const amount = 7n;

/** A table that the servers share, with a gate in front of each step and behind it. */
const table = (gate: (step: string) => Effect.Effect<void>, rows: Map<string, string>) =>
  Tx.Once.make({
    claim: (key, text) =>
      Effect.gen(function* () {
        yield* gate("before the claim");
        const there = rows.get(key);
        if (there === undefined) rows.set(key, text);
        yield* gate("after the claim");
        return there;
      }),
    swap: (key, was, text) =>
      Effect.gen(function* () {
        yield* gate("before a write");
        const isThere = rows.get(key) === was;
        if (isThere && text === undefined) rows.delete(key);
        if (isThere && text !== undefined) rows.set(key, text);
        yield* gate("after a write");
        return isThere;
      }),
  });

/** A program that stops for good at its step `at`: nothing runs after it, and no finalizer. */
const program = (at: number) => {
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
    gate,
    isDead: () => isDead,
    /** Its own connection: it knows no nonce that another program took. */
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

const pay: Call.Encoded = { to: bob.address, data: "0x", value: amount };
const payments = {
  "one call": { calls: [pay], signer: Alice },
  "two calls as one, of an account that delegates in it": {
    calls: [pay, { ...pay, to: carol.address }],
    signer: Batching,
  },
};

anvil("Tx.sendOnce, killed at each step", (it) => {
  for (const [name, { calls, signer }] of Object.entries(payments)) {
    it.effect(name, () =>
      Effect.gen(function* () {
        yield* deployed;
        const balance = Eth.getBalance(bob.address);
        const met: Array<string> = [];
        for (let at = 0; ; at++) {
          const before = yield* balance;
          const rows = new Map<string, string>();
          const run = ({ gate, transport }: ReturnType<typeof program>) =>
            Tx.sendOnce(calls, { key }).pipe(
              quickly,
              Effect.provide(signer, { local: true }),
              Effect.provide(table(gate, rows), { local: true }),
              transport,
            );
          const first = program(at);
          const killed = yield* Effect.forkDetach(run(first));
          yield* eventually(() => first.isDead() || killed.pollUnsafe() !== undefined);
          if (!first.isDead()) break;
          met.push(first.steps.at(-1)!);

          const receipts = yield* run(program(Number.POSITIVE_INFINITY));
          assert.strictEqual(receipts.length, 1, `killed ${met.at(-1)}`);
          assert.strictEqual((yield* balance) - before, amount, `killed ${met.at(-1)}`);
          // and once more
          assert.deepStrictEqual(yield* run(program(Number.POSITIVE_INFINITY)), receipts);
          assert.strictEqual((yield* balance) - before, amount, `killed ${met.at(-1)}`);
        }
        assert.deepStrictEqual(met, [
          "before the claim",
          "after the claim",
          "before a write",
          "after a write",
          "before it leaves",
          "after it left",
        ]);
      }),
    );
  }

  it.effect("two servers at the same time: one payment, and both have its receipt", () =>
    Effect.gen(function* () {
      const balance = Eth.getBalance(bob.address);
      for (let round = 0; round < 10; round++) {
        const before = yield* balance;
        const rows = new Map<string, string>();
        // the table answers one before the other, in every order
        const slow = (millis: number) => () => Effect.sleep(millis);
        const server = (millis: number) =>
          Tx.sendOnce(pay, { key }).pipe(
            quickly,
            Effect.provide(Alice, { local: true }),
            Effect.provide(table(slow(millis), rows), { local: true }),
            program(Number.POSITIVE_INFINITY).transport,
          );
        const [one, other] = yield* Effect.all([server(round % 4), server(round % 3)], {
          concurrency: "unbounded",
        });
        assert.deepStrictEqual(one, other);
        assert.strictEqual((yield* balance) - before, amount);
      }
    }),
  );

  it.effect("a server that signs after the other one paid: what it signed does not leave", () =>
    Effect.gen(function* () {
      const balance = Eth.getBalance(bob.address);
      const before = yield* balance;
      const rows = new Map<string, string>();
      const server = (gate: (step: string) => Effect.Effect<void>) =>
        Tx.sendOnce(pay, { key }).pipe(
          quickly,
          Effect.provide(Alice, { local: true }),
          Effect.provide(table(gate, rows), { local: true }),
          program(Number.POSITIVE_INFINITY).transport,
        );
      const claimed = yield* Deferred.make<void>();
      const paid = yield* Deferred.make<void>();
      const slow = yield* Effect.forkChild(
        server((step) =>
          step === "after the claim"
            ? Effect.andThen(Deferred.succeed(claimed, undefined), Deferred.await(paid))
            : Effect.void,
        ),
      );
      yield* Deferred.await(claimed);
      const receipt = yield* server(() => Effect.void);
      yield* Deferred.succeed(paid, undefined);
      assert.deepStrictEqual(yield* Fiber.join(slow), receipt);
      assert.strictEqual((yield* balance) - before, amount);
    }),
  );

  it.effect(
    "two alike, one signed and one only claimed: the signed one goes first, and both pay",
    () =>
      Effect.gen(function* () {
        const balance = Eth.getBalance(bob.address);
        const before = yield* balance;
        const rows = new Map<string, string>();
        const run = (key: string, { gate, transport }: ReturnType<typeof program>) =>
          Tx.sendOnce(pay, { key }).pipe(
            quickly,
            Effect.provide(Alice, { local: true }),
            Effect.provide(table(gate, rows), { local: true }),
            transport,
          );
        for (const [key, at] of [
          ["signed", 3],
          ["claimed", 1],
        ] as const) {
          const server = program(at);
          yield* Effect.forkDetach(run(key, server));
          yield* eventually(server.isDead);
        }
        // as the page of `Tx.sendOnce` says it: what never left has its nonce to take
        const next = program(Number.POSITIVE_INFINITY);
        const begun = [...rows].sort(([, one]) => (one.includes('"Sent"') ? -1 : 1));
        assert.deepStrictEqual(
          begun.map(([key]) => key),
          ["signed", "claimed"],
        );
        for (const [key] of begun) yield* run(key, next);
        assert.strictEqual((yield* balance) - before, 2n * amount);
      }),
  );
});
