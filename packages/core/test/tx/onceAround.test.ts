import { assert, describe, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Struct } from "effect";
import { TestClock } from "effect/testing";
import { type Hash, Signer, Tx } from "../../src/index.ts";
import * as MockPool from "../harness/mockPool.ts";
import { Alice, alice, bob, pay } from "../signer/local/kit.ts";
import { table } from "./table.ts";

// `Tx.sendOnce` with a signer of a program around one of the library: it asks that one first, and pays
// in a way of its own when that one refuses. Nobody here knows what it does after a refusal.

const key = "invoice-7";
const payment = pay(bob.address);
// the node of these tests says no fees
const fields = { gas: 21_000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 1n };
const relayed = `0x${"4e".repeat(32)}` as Hash.Hash;

/** A signer that pays with a key, and has a relayer pay when the key cannot. */
const around = () => {
  const node = MockPool.make();
  const { rows, Table } = table();
  const relayer = { asked: 0, answers: Deferred.makeUnsafe<void>() };
  const Around = Layer.effect(Signer.Sender)(
    Effect.map(Signer.Sender, (inner) => ({
      ...Struct.omit(inner, ["signsHere"]),
      submit: (request) =>
        Effect.catch(inner.submit(request), () =>
          Effect.gen(function* () {
            relayer.asked++;
            yield* Deferred.await(relayer.answers);
            const { from, chainId } = request;
            return { _tag: "Transactions", hashes: [relayed], from, chainId } as const;
          }),
        ),
    })),
  ).pipe(Layer.provide(Alice));
  const send = Tx.sendOnce(payment, { key, fields }).pipe(
    Effect.provide([Around, Table], { local: true }),
    node.provide,
  );
  return { node, rows, relayer, send };
};

describe("Tx.sendOnce, with a signer of a program around one of the library", () => {
  it.effect("cut while it pays in its own way: the key stays, and nobody pays twice", () =>
    Effect.gen(function* () {
      const { node, rows, relayer, send } = around();
      node.state.always = "insufficient funds for gas * price + value";
      const first = yield* Effect.forkChild(send);
      yield* TestClock.adjust("1 second");
      assert.strictEqual(relayer.asked, 1);
      yield* Fiber.interrupt(first);
      assert.strictEqual(rows.size, 1, "the key was freed while the relayer may pay");
      const lost = yield* Effect.flip(send);
      assert.strictEqual(relayer.asked, 1, "the relayer was asked twice");
      assert.instanceOf(lost, Tx.Lost);
      assert.deepStrictEqual(lost.reason, { _tag: "Unanswered" });
      assert.isAbove(node.sends.length, 0, alice.address);
    }),
  );
});
