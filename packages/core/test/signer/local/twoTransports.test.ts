import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { Signer, Transport, Tx } from "../../../src/index.ts";
import { programs } from "../../harness/page.ts";
import { Alice, alice, keyOf } from "./kit.ts";
import * as Ledger from "./ledger.ts";
import { open, send } from "./pool.ts";

// One key, and two transports of a chain, as two processes have them. The node behind the second one
// has not heard of what the first one took. What `reference/signer/nonces` says of it.

const more = {
  maxFeePerGas: 2n * open.maxFeePerGas,
  maxPriorityFeePerGas: 2n * open.maxPriorityFeePerGas,
};

const page = programs<{ readonly oneCounter: Signer.Nonces }>("reference/signer/nonces", [
  "one-counter.ts",
]);

/** The same node, for a transport that is another one, and that counts what is mined. */
const second = Effect.updateService(Transport.Transport, (transport) => ({
  ...transport,
  request: (method, params) =>
    transport.request(
      method,
      method === "eth_getTransactionCount" ? [alice.address, "latest"] : params,
    ),
}));

/** Sends 7 wei through one, then `value` through the other, and waits for both. */
const both = (value: bigint, fields: Tx.Fields = open) => {
  const node = Ledger.make();
  /** What an effect ends in, as the clock goes on. */
  const over = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const running = yield* Effect.forkChild(Effect.exit(effect));
      while (running.pollUnsafe() === undefined) yield* TestClock.adjust("1 second");
      return yield* Fiber.join(running);
    });
  return Effect.gen(function* () {
    const sent = [yield* over(send(open, 7n)), yield* over(second(send(fields, value)))] as const;
    node.mine();
    const [first, last] = yield* Effect.forEach(sent, (exit, index) => {
      const waiting = Effect.flatMap(exit, (pending) => Tx.wait(pending));
      return Effect.result(Effect.flatten(over(index === 0 ? waiting : second(waiting))));
    });
    return { first: first!, last: last!, paid: node.chain().map(({ value }) => value) };
  }).pipe(node.provide);
};

const reasonOf = (error: object) =>
  "reason" in error && (error.reason as { readonly _tag?: string })._tag;

describe("one key, two transports of a chain", () => {
  it.effect("two payments alike: both are said to be made, and one was", () =>
    Effect.gen(function* () {
      for (const fields of [open, more]) {
        const { first, last, paid } = yield* both(7n, fields);
        assert.deepStrictEqual([first._tag, last._tag], ["Success", "Success"]);
        assert.deepStrictEqual(paid, [7n]);
      }
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("two that differ: the second is refused, or takes the place of the first", () =>
    Effect.gen(function* () {
      const same = yield* both(8n);
      assert(same.last._tag === "Failure" && same.first._tag === "Success");
      assert.strictEqual(reasonOf(same.last.failure), "ReplacementUnderpriced");
      assert.deepStrictEqual(same.paid, [7n]);
      const higher = yield* both(8n, more);
      assert(higher.first._tag === "Failure" && higher.last._tag === "Success");
      assert.instanceOf(higher.first.failure, Tx.Dropped);
      assert.strictEqual(reasonOf(higher.first.failure), "Replaced");
      assert.deepStrictEqual(higher.paid, [8n]);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("with the counter of the page, each is paid", () =>
    Effect.gen(function* () {
      for (const [value, fields] of [
        [7n, open],
        [7n, more],
        [8n, more],
      ] as const) {
        // loaded again for each chain: a program has one
        const { oneCounter } = yield* page;
        const { first, last, paid } = yield* both(value, fields).pipe(
          Effect.provide(Signer.privateKey(keyOf(alice), { nonces: oneCounter })),
        );
        assert.deepStrictEqual([first._tag, last._tag], ["Success", "Success"]);
        assert.deepStrictEqual(paid, [7n, value]);
      }
    }),
  );
});
