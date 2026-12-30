import { assert } from "@effect/vitest";
import { type Duration, Effect, Fiber, Option, Semaphore } from "effect";
import { type Call, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { unreachable } from "../harness/mockPool.ts";
import { Alice, alice, bob } from "../signer/local/kit.ts";
import { afterwards, aLook, eventually, quickly } from "../tx/kit.ts";
import { settled } from "./failures.ts";

// The examples of `reference/tx/speed-up`, run as the page has them. The bot is told how long to
// wait: the page says 36 seconds.

const gwei = 10n ** 9n;

const insist = <A, E>(call: Call.Call<A, E>, patience: Duration.Input) =>
  Effect.gen(function* () {
    let pending = yield* Tx.submit(call);
    // refused, or at the limit: what was sent before still stands, so it is still waited for
    const orAsBefore = Effect.orElseSucceed(() => pending);
    for (let raises = 0; raises < 5; raises++) {
      const receipts = yield* settled(pending, [call]).pipe(Effect.timeoutOption(patience));
      if (Option.isSome(receipts)) return receipts.value;
      pending = yield* Tx.speedUp(pending, { maxGasPrice: 200n * gwei }).pipe(orAsBefore);
    }
    // the payment can still win
    return yield* settled(yield* Tx.cancel(pending).pipe(orAsBefore), [call]);
  });

const outcome = (pending: Tx.Pending) =>
  Tx.wait(pending).pipe(
    // the call was made: at its first fees, at its last, or before a cancellation could stop it
    Effect.map(([receipt]) => `Paid: ${receipt?.transactionHash}`),
    Effect.catchTag("TxDropped", ({ reason, replacedBy }) =>
      Effect.succeed(
        // it will never be made
        reason._tag === "Cancelled" ? `Cancelled by ${replacedBy}` : `Replaced by ${replacedBy}`,
      ),
    ),
  );

const raise = (pending: Tx.Pending, maxGasPrice: bigint) =>
  Tx.speedUp(pending, { maxGasPrice }).pipe(
    Effect.catchTag("SignerError", (error) =>
      error.reason._tag === "ReplacementUnderpriced"
        ? Effect.as(
            Effect.logWarning(`Still waiting. A cap of ${maxGasPrice} wei was too low`),
            pending,
          )
        : Effect.fail(error),
    ),
  );

const buttons = (localStorage: Pick<Storage, "getItem" | "setItem">) => {
  const one = Semaphore.makeUnsafe(1);
  const store = (pending: Tx.Pending) =>
    Effect.sync(() => localStorage.setItem("payment", Tx.toJson(pending)));

  /** Runs one of the two on what is stored, and stores what it gives. One press at a time. */
  const pressed = (press: typeof Tx.speedUp) =>
    Effect.gen(function* () {
      const stored = yield* Effect.fromOption(yield* Tx.fromJson(localStorage.getItem("payment")));
      return yield* Effect.tap(press(stored), store);
    }).pipe(
      // of a list, one was refused: `sent` has those that were replaced
      Effect.tapErrorTag("TxPartial", ({ sent }) => store(sent)),
      Semaphore.withPermit(one),
    );
  return { speedUp: pressed(Tx.speedUp), cancel: pressed(Tx.cancel), store };
};

const memory = () => {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
};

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

  it.effect("the node misses an answer after a raise: the bot goes on, and it is paid once", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const [had, before] = [yield* balance, yield* used];
      const requests = Counting.make();
      const missed: Array<string> = [];
      /** The first receipt that is asked for after the raise gets no answer. */
      const misses = Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            Effect.suspend(() => {
              const isRaised = requests.count("eth_sendRawTransaction") >= 2;
              if (!isRaised || missed.length > 0 || method !== "eth_getTransactionReceipt")
                return inner.request(method, params);
              missed.push(method);
              return Effect.fail(unreachable);
            }),
        }),
      );
      const paying = yield* Effect.forkChild(
        insist(payment, "300 millis").pipe(requests.provide, misses),
      );
      yield* eventually(() => requests.count("eth_sendRawTransaction") >= 3);
      yield* Chain.mine();
      yield* Fiber.join(paying);
      assert.strictEqual(missed.length, 1);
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
      assert.strictEqual(error.reason._tag, "Cancelled");
      assert.strictEqual(yield* balance, had);
      assert.strictEqual((yield* used) - before, 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the bot reaches its limit: it is cancelled all the same, and nothing is paid", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      // twice the base fee and the tip: a cap of 171 gwei. Raised once it is 193, and then 200 is too little
      yield* Anvil.setNextBlockBaseFeePerGas(85n * gwei);
      yield* Chain.mine();
      yield* Anvil.setNextBlockBaseFeePerGas(85n * gwei);
      const [had, before] = [yield* balance, yield* used];
      const requests = Counting.make();
      const paying = yield* Effect.forkChild(
        Effect.flip(insist(payment, "50 millis")).pipe(requests.provide),
      );
      // the payment, one raise and the cancellation: the four other raises are over the limit
      yield* eventually(() => requests.count("eth_sendRawTransaction") === 3);
      yield* aLook;
      yield* Chain.mine();
      const error = yield* Fiber.join(paying);
      assert(error._tag === "TxDropped");
      assert.strictEqual(error.reason._tag, "Cancelled");
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 3);
      assert.strictEqual(yield* balance, had);
      assert.strictEqual((yield* used) - before, 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("both buttons at once: the cancellation is stored, and no press after it pays", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const had = yield* balance;
      const localStorage = memory();
      const { speedUp, cancel, store } = buttons(localStorage);
      yield* store(yield* Tx.submit(payment));
      yield* Effect.all([cancel, speedUp], { concurrency: "unbounded" });
      // after a reload
      const last = yield* buttons(localStorage).speedUp;
      yield* Chain.mine();
      assert.match(yield* outcome(last), /^Cancelled by /);
      assert.strictEqual(yield* balance, had);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("two buttons after a reload, and what is said of the payment", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const localStorage = memory();
      const { speedUp, cancel, store } = buttons(localStorage);

      const first = yield* Tx.submit(payment);
      yield* store(first);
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
