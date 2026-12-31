import { assert, it } from "@effect/vitest";
import { Effect, Result } from "effect";
import { type Address, Call, Eip1193, Tx } from "../../src/index.ts";
import { MockProvider } from "../../src/testing.ts";
import { timedOutAt } from "../harness/interruptedAt.ts";
import { Alice } from "../signer/local/kit.ts";
import { quickly } from "./kit.ts";

// The time of a send can be over between any two of its operations. Whenever that is, what it says of
// each call has to be true: a payment that is said to be unsent is made again.

const calls = ["71", "72"].map((byte) => ({
  to: `0x${byte.repeat(20)}` as Address.Address,
  value: 1n,
}));
const fields = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };

it.live.each([1, 2])(
  "a time limit that is over at any operation of a send of %i",
  (count) =>
    Effect.gen(function* () {
      const list = calls.slice(0, count);
      for (let step = 0, isDone = false; !isDone; step++) {
        yield* Effect.gen(function* () {
          const sending = Tx.send(list, { fields, batch: "never", timeout: "1 hour" });
          const { result, isOver } = yield* timedOutAt(sending, step);
          isDone = isOver;
          const paid = yield* Effect.forEach(list, ({ to }) => Call.balance(to));
          const made = paid.filter((value) => value > 0n).length;
          const at = `at operation ${step}, with ${made} paid`;
          if (Result.isSuccess(result)) return assert.strictEqual(made, count, at);
          const error = result.failure;
          if (Tx.isUnsent(error)) return assert.strictEqual(made, 0, at);
          assert(error._tag === "TxPartial" || error._tag === "TxLost", at);
          // what is said to have left did, but for the last one, which may be on its way
          assert.include([error.failedAt ?? count, (error.failedAt ?? count) - 1], made, at);
        }).pipe(
          Effect.provide(Alice),
          Effect.provide(Eip1193.layer(MockProvider.make(MockProvider.node()))),
        );
      }
    }).pipe(quickly),
  60_000,
);
