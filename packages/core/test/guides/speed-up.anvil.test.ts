import { assert } from "@effect/vitest";
import { type Duration, Effect, Fiber, Option } from "effect";
import { type Call, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { Alice, alice, bob } from "../signer/local/kit.ts";
import { afterwards, aLook, eventually, quickly } from "../tx/kit.ts";

// The examples of `reference/tx/speed-up`, run as the page has them. The bot is told how long to
// wait: the page says 36 seconds.

const gwei = 10n ** 9n;

const insist = <A, E>(call: Call.Call<A, E>, patience: Duration.Input) =>
  Effect.gen(function* () {
    let pending = yield* Tx.submit(call);
    for (let raises = 0; raises < 5; raises++) {
      const receipts = yield* Tx.wait(pending).pipe(Effect.timeoutOption(patience));
      if (Option.isSome(receipts)) return receipts.value;
      // the same call at the same nonce. Mined a moment ago: nothing is sent, and the wait says so
      pending = yield* Tx.speedUp(pending, { limit: 200n * gwei });
    }
    return yield* Tx.wait(yield* Tx.cancel(pending));
  });

const outcome = (pending: Tx.Pending) =>
  Tx.wait(pending).pipe(
    // the call was made: at its first fees, at its last, or before a cancellation could stop it
    Effect.map(([receipt]) => `Paid: ${receipt?.transactionHash}`),
    Effect.catchTag("TxDropped", ({ reason, replacedBy }) =>
      Effect.succeed(
        // it will never be made
        reason === "cancelled" ? `Cancelled by ${replacedBy}` : `Replaced by ${replacedBy}`,
      ),
    ),
  );

const raise = (pending: Tx.Pending, limit: bigint) =>
  Tx.speedUp(pending, { limit }).pipe(
    Effect.catchTag("SignerError", (error) =>
      error.reason === "ReplacementUnderpriced"
        ? Effect.as(Effect.logWarning(`Still waiting, at ${limit} wei`), pending)
        : Effect.fail(error),
    ),
  );

const payment = { to: bob.address, value: 7n };
const balance = Eth.getBalance(bob.address, "latest");
const used = Eth.getTransactionCount(alice.address, "latest");

anvil("guides: speed up or cancel", (it) => {
  it.effect("the bot raises until the payment is mined: it is paid once", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const [had, before] = [yield* balance, yield* used];
      const requests = Counting.make();
      const paying = yield* Effect.forkChild(
        insist(payment, "300 millis").pipe(requests.provide, Effect.result),
      );
      yield* eventually(() => requests.count("eth_sendRawTransaction") >= 3);
      yield* Chain.mine();
      const paid = yield* Fiber.join(paying);
      // two raises, or more on a machine that is busy: the first one mined ends it
      assert.strictEqual(paid._tag, "Success");
      assert.strictEqual((yield* balance) - had, 7n);
      assert.strictEqual((yield* used) - before, 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the bot gives up: it is cancelled, and nothing is paid", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const [had, before] = [yield* balance, yield* used];
      const requests = Counting.make();
      const paying = yield* Effect.forkChild(
        Effect.flip(insist(payment, "50 millis")).pipe(requests.provide),
      );
      // the payment, five raises and the cancellation
      yield* eventually(() => requests.count("eth_sendRawTransaction") === 7);
      yield* aLook;
      yield* Chain.mine();
      const error = yield* Fiber.join(paying);
      assert.instanceOf(error, Tx.Dropped);
      assert.strictEqual(error.reason, "cancelled");
      assert.strictEqual(yield* balance, had);
      assert.strictEqual((yield* used) - before, 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("two buttons after a reload, and what is said of the payment", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const items = new Map<string, string>();
      const localStorage = {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
      };
      /** Runs one of the two on what is stored, and stores what it gives. */
      const pressed = (press: typeof Tx.speedUp) =>
        Effect.gen(function* () {
          const stored = yield* Effect.fromOption(Tx.fromJson(localStorage.getItem("payment")));
          const pending = yield* press(stored);
          localStorage.setItem("payment", Tx.toJson(pending));
          return pending;
        });
      const speedUp = pressed(Tx.speedUp);
      const cancel = pressed(Tx.cancel);

      const first = yield* Tx.submit(payment);
      localStorage.setItem("payment", Tx.toJson(first));
      yield* speedUp;
      const last = yield* cancel;
      yield* Chain.mine();
      const said = `Cancelled by ${last.others![0]![1]}`;
      assert.strictEqual(yield* outcome(last), said);
      // the pending of before finds it too
      assert.strictEqual(yield* afterwards(outcome(first)), said);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("at the limit, the pending is still good", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const fields = { maxFeePerGas: 9n * gwei, maxPriorityFeePerGas: gwei };
      const first = yield* Tx.submit(payment, { fields });
      const raised = yield* raise(first, 10n * gwei);
      assert.notStrictEqual(raised, first);
      assert.strictEqual(yield* raise(raised, 10n * gwei), raised);
      yield* Chain.mine();
      assert.match(yield* outcome(raised), /^Paid: /);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
