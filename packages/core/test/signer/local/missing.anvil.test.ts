import { assert } from "@effect/vitest";
import { Effect, Fiber, Logger } from "effect";
import { keccak256 } from "viem";
import { type Address, Signer, Transport, Tx } from "../../../src/index.ts";
import { Anvil, Eth } from "../../../src/rpc.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Chain from "../../harness/chain.ts";
import * as Counting from "../../harness/counting.ts";
import {
  aheadOfTime,
  eventually,
  fees,
  more,
  quickly,
  sendNow,
  TEN_SECONDS,
} from "../../tx/kit.ts";
import { Token } from "../../contract/definitions.ts";
import * as TokenCode from "../../fixtures/contracts/Token.ts";
import { deploy } from "../../harness/deploy.ts";
import { hurry } from "../../harness/hurry.ts";
import { Alice, alice, bob, carol, mined, pay, receipts, sent, submit } from "./kit.ts";

// What a node loses of an account, on a real one: a reorg, a drop, another program on the key.
// Each ends with what was paid.

/** Keeps what is logged at a warning. */
const logging = () => {
  const logs: Array<string> = [];
  const keep = Logger.map(Logger.formatLogFmt, (line) => {
    if (line.includes("level=WARN")) logs.push(line);
  });
  return { logs, provide: Effect.provide(Logger.layer([keep])) };
};

const send = (fields: Tx.Fields = {}, value = 1n, to: Address.Address = bob.address) =>
  sent(alice.address, [pay(to, value)], { fields });

/** A payment to carol, whose balance says what was paid in the end. */
const toCarol = (value: bigint, fields: Tx.Fields = fees) => send(fields, value, carol.address);

/** What carol was paid since now. */
const purse = Effect.map(Eth.getBalance(carol.address, "latest"), (before) =>
  Effect.map(Eth.getBalance(carol.address, "latest"), (now) => now - before),
);

/** Another wallet on the key: the node has the account unlocked. */
const elsewhere = (fields: Partial<Parameters<typeof Eth.sendTransaction>[0]> = {}) =>
  Eth.sendTransaction({ from: alice.address, to: bob.address, value: 2n, ...fields });

/** The failure of a wait whose transaction was replaced a block ago, ten seconds later. */
const replaced = (pending: Tx.Transactions, clock: ReturnType<typeof aheadOfTime>) =>
  Effect.gen(function* () {
    const waiting = yield* Effect.forkChild(Effect.flip(Tx.wait(pending)));
    // it looks at the head there is, then at the one that is mined here
    const mining = yield* Effect.forkChild(
      Effect.forever(
        Effect.sleep("50 millis").pipe(
          Effect.andThen(clock.skip(TEN_SECONDS)),
          Effect.andThen(Chain.mine()),
        ),
      ),
    );
    const failure = yield* Fiber.join(waiting);
    yield* Fiber.interrupt(mining);
    return failure;
  });

const cancelled = (nonce: number) => elsewhere({ to: alice.address, value: 0n, nonce, ...more });

anvil("what the node lost of a local signer", (it) => {
  it.effect("a reorg that loses a transaction: it is sent again, and both are mined", () => {
    const { logs, provide } = logging();
    const clock = aheadOfTime();
    return Effect.gen(function* () {
      const first = yield* send();
      // the program was told that it is mined, and still wants it
      yield* Tx.wait(first);
      yield* Chain.reorg(1);
      yield* clock.skip(TEN_SECONDS);
      assert.isNull(yield* Eth.getTransactionReceipt(first.hashes[0]!));
      assert.strictEqual(yield* mined(alice.address), 0);

      const second = yield* send();
      assert.deepStrictEqual(second.nonces, [1]);
      // the same transaction, by the same hash
      yield* Effect.forEach([first, second], receipts);
      assert.strictEqual(yield* mined(alice.address), 2);
      assert.deepStrictEqual(logs, []);
    }).pipe(provide, clock.provide, Effect.provide(Alice), quickly);
  });

  it.effect("a reorg that keeps it: nothing is sent again", () => {
    const { logs, provide } = logging();
    const counter = Counting.make();
    return Effect.gen(function* () {
      yield* receipts(yield* send());
      yield* Chain.reorg(1, { keep: true });
      const second = yield* send().pipe(counter.provide);
      yield* receipts(second);
      assert.deepStrictEqual(second.nonces, [1]);
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 1);
      assert.deepStrictEqual(logs, []);
    }).pipe(provide, Effect.provide(Alice));
  });

  it.effect("one dropped among three: it is sent again, and what waited behind it", () => {
    const clock = aheadOfTime();
    return Effect.gen(function* () {
      yield* Chain.automine(false);
      const pendings = [yield* send(), yield* send(), yield* send()];
      yield* Chain.drop(pendings[1]!.hashes[0]!);
      yield* clock.skip(TEN_SECONDS);
      pendings.push(yield* send());
      assert.deepStrictEqual(
        pendings.flatMap(({ nonces }) => nonces),
        [0, 1, 2, 3],
      );
      yield* Chain.mine();
      yield* Effect.forEach(pendings, receipts);
    }).pipe(clock.provide, Effect.provide(Alice));
  });

  it.effect("a reorg while a wait runs: the wait has it sent again, and ends on its receipt", () =>
    Effect.gen(function* () {
      const clock = aheadOfTime();
      const receipt = yield* Effect.gen(function* () {
        const first = yield* send();
        yield* Tx.wait(first);
        const waiting = yield* Effect.forkChild(Tx.wait(first, { confirmations: 3 }));
        yield* clock.skip(TEN_SECONDS);
        yield* Chain.reorg(1);
        // nothing else is sent: mining goes on until the wait has what it wants
        const mining = yield* Effect.forkChild(
          Effect.forever(Effect.andThen(Chain.mine(), Effect.sleep("20 millis"))),
        );
        const [receipt] = yield* Fiber.join(waiting);
        yield* Fiber.interrupt(mining);
        assert.strictEqual(receipt!.transactionHash, first.hashes[0]);
        return receipt!;
      }).pipe(clock.provide);
      assert.isAbove(Number(receipt.blockNumber), 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("one the account cannot pay for now: the send says so, and it is paid later", () => {
    const clock = aheadOfTime();
    return Effect.gen(function* () {
      const paid = yield* purse;
      yield* Chain.automine(false);
      const payment = yield* toCarol(10n ** 18n);
      yield* Chain.drop(payment.hashes[0]!);
      yield* clock.skip(TEN_SECONDS);
      yield* Anvil.setBalance(alice.address, 5n * 10n ** 17n);
      const error = yield* Effect.flip(submit(alice.address, [pay(bob.address)]));
      assert(error._tag === "SignerError");
      assert.strictEqual(error.reason._tag, "InsufficientFunds");
      assert.include(
        error.message,
        `The node lost ${payment.hashes[0]} (nonce 0), and refuses it now`,
      );
      assert.match(error.message, /insufficient funds/i);

      yield* Anvil.setBalance(alice.address, 5n * 10n ** 18n);
      const next = yield* send();
      assert.deepStrictEqual(next.nonces, [1]);
      yield* Chain.mine();
      yield* Effect.forEach([payment, next], receipts);
      assert.strictEqual(yield* paid, 10n ** 18n);
    }).pipe(clock.provide, Effect.provide(Alice), hurry);
  });

  it.effect("a cancellation that was cut short: the payment never comes back", () => {
    let late = false;
    /** The node takes what it is given, and its answer does not come. */
    const lateAnswers = Effect.updateService(Transport.Transport, (inner) =>
      Transport.Transport.of({
        request: (method, params) =>
          Effect.suspend(() =>
            late && method === "eth_sendRawTransaction"
              ? Effect.andThen(inner.request(method, params), Effect.never)
              : inner.request(method, params),
          ),
      }),
    );
    return Effect.gen(function* () {
      const paid = yield* purse;
      yield* Chain.automine(false);
      yield* toCarol(1000n);
      late = true;
      const cancelling = yield* Effect.forkChild(
        send({ ...more, gas: 21_000n, nonce: 0 }, 0n, alice.address),
      );
      yield* Effect.repeat(Eth.getTransactionBySenderAndNonce(alice.address, 0), {
        until: (transaction) => transaction?.value === 0n,
      });
      yield* Fiber.interrupt(cancelling);
      late = false;
      yield* Chain.mine();
      yield* Chain.automine(true);
      yield* Chain.reorg(1);
      const next = yield* send();
      yield* receipts(next);
      assert.strictEqual(yield* paid, 0n);
    }).pipe(lateAnswers, Effect.provide(Alice), hurry);
  });
});

anvil("another program on the key of a local signer", (it) => {
  it.effect("its transactions are counted: the next nonce is past them", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      yield* send();
      yield* elsewhere();
      yield* elsewhere();
      assert.deepStrictEqual((yield* send()).nonces, [3]);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect(
    "one of them is dropped: MissingNonce names it, and a send at it frees the rest",
    () => {
      const clock = aheadOfTime();
      return Effect.gen(function* () {
        yield* Chain.automine(false);
        const first = yield* send();
        const other = yield* elsewhere();
        const third = yield* send();
        assert.deepStrictEqual(third.nonces, [2]);
        // the node drops what waited behind it too
        yield* Chain.drop(other);

        const error = yield* Effect.flip(submit(alice.address, [pay(bob.address)]));
        assert.instanceOf(error, Signer.Error);
        assert.deepStrictEqual((error as Signer.Error).reason, { _tag: "MissingNonce", nonce: 1 });

        const filled = yield* send({ nonce: 1 });
        yield* clock.skip(TEN_SECONDS);
        const next = yield* send();
        assert.deepStrictEqual(next.nonces, [3]);
        yield* Chain.mine();
        yield* Effect.forEach([first, filled, third, next], receipts);
        assert.strictEqual(yield* mined(alice.address), 4);
      }).pipe(clock.provide, Effect.provide(Alice), hurry);
    },
  );

  it.effect("payments above a missing nonce are all paid, once something is sent at it", () =>
    Effect.gen(function* () {
      const paid = yield* purse;
      yield* Chain.automine(false);
      yield* sent(alice.address, [pay(carol.address, 1000n), pay(carol.address, 5000n)], {
        fields: [
          { ...fees, nonce: 1 },
          { ...fees, nonce: 2 },
        ],
      });
      const error = yield* Effect.flip(submit(alice.address, [pay(bob.address)]));
      assert(error._tag === "SignerError" && error.reason._tag === "MissingNonce");
      assert.strictEqual(error.reason.nonce, 0);
      yield* send({ ...more, nonce: error.reason.nonce });
      const batch = yield* sent(alice.address, [pay(bob.address), pay(bob.address)], {
        fields: more,
      });
      assert.deepStrictEqual(batch.nonces, [3, 4]);
      yield* Chain.mine();
      yield* receipts(batch);
      assert.strictEqual(yield* paid, 6000n);
    }).pipe(Effect.provide(Alice), hurry),
  );

  it.effect("it cancelled a payment, which is signed again, then a reorg: paid once", () => {
    const { logs, provide } = logging();
    const clock = aheadOfTime();
    return Effect.gen(function* () {
      const paid = yield* purse;
      yield* Chain.automine(false);
      const first = yield* toCarol(1000n);
      yield* cancelled(0);
      yield* Chain.mine();
      const dropped = yield* replaced(first, clock);
      assert.strictEqual(dropped._tag, "TxDropped");

      // it is over: signed again
      yield* Chain.automine(true);
      const second = yield* toCarol(1000n);
      yield* receipts(second);
      yield* Chain.reorg(Number(yield* Eth.blockNumber()));
      yield* clock.skip(TEN_SECONDS);
      assert.strictEqual(yield* mined(alice.address), 0);
      const third = yield* send();
      assert.deepStrictEqual([second.nonces, third.nonces], [[1], [2]]);
      assert.deepStrictEqual(yield* paid, 0n);
      // nothing brings the first back. The nonce it had is known to be used, and is named
      yield* eventually(() => logs.length > 0);
      assert.include(logs[0], "The node expects nonce 0");
      yield* receipts(yield* send({ nonce: 0 }));
      yield* receipts(third);
      assert.strictEqual(yield* paid, 1000n);
    }).pipe(provide, clock.provide, Effect.provide(Alice), hurry, quickly);
  });

  it.effect("the same with nothing sent after the reorg: a wait on the second, paid once", () => {
    const clock = aheadOfTime();
    return Effect.gen(function* () {
      const paid = yield* purse;
      yield* Chain.automine(false);
      const first = yield* toCarol(1000n);
      yield* cancelled(0);
      yield* Chain.mine();
      yield* replaced(first, clock);
      const second = yield* toCarol(1000n);
      yield* Chain.mine();
      yield* receipts(second);
      const waiting = yield* Effect.forkChild(Tx.wait(second, { confirmations: 3 }));
      yield* clock.skip(TEN_SECONDS);
      yield* Chain.reorg(Number(yield* Eth.blockNumber()));
      // the other wallet's comes back, and the second one after it
      const counting = Eth.getTransactionCount(alice.address, "pending");
      yield* cancelled(0);
      const mining = yield* Effect.forkChild(
        Effect.forever(Effect.andThen(Chain.mine(), Effect.sleep("20 millis"))),
      );
      yield* Effect.repeat(counting, { until: (count) => count === 2 });
      yield* Fiber.join(waiting);
      yield* Fiber.interrupt(mining);
      assert.strictEqual(yield* paid, 1000n);
    }).pipe(clock.provide, Effect.provide(Alice), quickly);
  });
});

/** Mines a block, then moves the clock ahead, until the wait is over. */
const whileMining = <A, E>(
  waiting: Fiber.Fiber<A, E>,
  clock: ReturnType<typeof aheadOfTime>,
  millis: number,
) =>
  Effect.gen(function* () {
    const later = Effect.andThen(Effect.sleep("30 millis"), clock.skip(millis));
    const mining = yield* Effect.forkChild(Effect.forever(Effect.andThen(Chain.mine(), later)));
    const over = yield* Fiber.join(waiting);
    yield* Fiber.interrupt(mining);
    return over;
  });

anvil("a payment that reverted, and is signed again", (it) => {
  for (const how of ["one more send", "a wait on the second"]) {
    it.effect(`then a reorg, and ${how}: it is paid once`, () => {
      const clock = aheadOfTime();
      return Effect.gen(function* () {
        const token = yield* deploy(TokenCode);
        const start = Number(yield* Eth.blockNumber());
        const transfer = Token(token).transfer(carol.address, 1000n);
        const options = { fields: { ...fees, gas: 100_000n } };
        // alice has none yet
        const error = yield* Effect.flip(Tx.send(transfer, options));
        assert.strictEqual(error._tag, "TxReverted");
        const given = { to: token, data: Token.mint(alice.address, 5000n) };
        yield* sendNow(bob.address, given);
        const second = yield* Tx.submit(transfer, options);
        yield* Tx.wait(second);
        yield* clock.skip(TEN_SECONDS);

        const waiting = yield* Effect.forkChild(
          how === "one more send" ? Effect.void : Tx.wait(second, { confirmations: 3 }),
        );
        yield* Chain.reorg(Number(yield* Eth.blockNumber()) - start);
        // she has some first, on the new chain
        yield* sendNow(bob.address, given);
        // the token was deployed at nonce 0. The one that reverted is not sent again: its nonce is
        // free, and what this puts there lets the second through
        if (how === "one more send") yield* send(fees);
        // the wait has its signer look, more than once
        const block = Effect.andThen(Chain.mine(), Effect.sleep("100 millis"));
        yield* Effect.repeat(Effect.andThen(block, clock.skip(TEN_SECONDS)), { times: 4 });
        yield* cancelled(1);
        yield* how === "one more send" ? send(fees) : whileMining(waiting, clock, TEN_SECONDS);
        yield* Effect.repeat(mined(alice.address), { until: (count) => count >= 3 });
        assert.strictEqual(yield* Token(token).balanceOf(carol.address), 1000n);
      }).pipe(quickly, clock.provide, Effect.provide(Alice));
    });
  }
});

anvil("a payment a wait lost", (it) => {
  it.effect("is sent again at the nonce the failure says: paid once, though it came back", () => {
    const clock = aheadOfTime();
    return Effect.gen(function* () {
      const paid = yield* purse;
      yield* Chain.automine(false);
      const [hash] = (yield* toCarol(1000n)).hashes;
      const raw = (yield* Eth.getRawTransactionByHash(hash!))!;
      yield* Chain.drop(hash!);
      // the node would refuse it: the account has nothing left
      const wealth = yield* Eth.getBalance(alice.address, "latest");
      yield* Anvil.setBalance(alice.address, 100n);
      const waiting = yield* Effect.forkChild(Effect.flip(Tx.wait(hash!)));
      const error = yield* whileMining(waiting, clock, 20_000);
      assert.instanceOf(error, Tx.Lost);
      const { reason } = error as Tx.Lost;
      assert(reason._tag === "UnknownTransaction");
      assert.strictEqual(reason.nonce, 0);
      assert.include(error.message, "send it at its nonce: fields: { nonce: 0 }");

      yield* Anvil.setBalance(alice.address, wealth);
      yield* Eth.sendRawTransaction(raw);
      // one of the two is mined, whichever the node keeps
      const again = yield* toCarol(1000n, { ...more, nonce: reason.nonce });
      yield* Chain.mine();
      yield* receipts(again);
      assert.isNull(yield* Eth.getTransactionReceipt(hash!));
      assert.strictEqual(yield* paid, 1000n);
    }).pipe(quickly, clock.provide, Effect.provide(Alice));
  });
});

anvil("a relay that gives up", (it) => {
  it.effect(
    "a wait has no end of its own: after a timeout, the payment is sent at its nonce",
    () => {
      const clock = aheadOfTime();
      const relay = Tx.Broadcast.of({ send: (raw) => Effect.sync(() => keccak256(raw)) });
      return Effect.gen(function* () {
        const paid = yield* purse;
        yield* receipts(yield* send());
        const given = yield* toCarol(1000n).pipe(Effect.provideService(Tx.Broadcast, relay));
        assert.deepStrictEqual(given.nonces, [1]);
        // the relay may still have it: what follows is above it
        const above = yield* toCarol(5n);
        assert.deepStrictEqual(above.nonces, [2]);

        for (const waits of [Tx.wait(given), Tx.wait(given.hashes[0]!)]) {
          const waiting = yield* Effect.forkChild(waits);
          // five minutes, and a block at each step
          for (let step = 0; step < 6; step++) {
            yield* clock.skip(60_000);
            yield* Chain.mine();
            yield* Effect.sleep("50 millis");
          }
          assert.isUndefined(waiting.pollUnsafe());
          yield* Fiber.interrupt(waiting);
        }
        // with no nonce it would be paid beside the first, if the relay sends that one after all
        const again = yield* toCarol(1000n, { ...fees, nonce: 1 });
        assert.deepStrictEqual(again.nonces, [1]);
        yield* receipts(above);
        assert.strictEqual(yield* paid, 1005n);
      }).pipe(clock.provide, Effect.provide(Alice), quickly);
    },
  );
});

anvil("a chain that a test takes back", (it) => {
  it.effect("Anvil.revert, then Signer.Nonces.reset: nothing sent before goes again", () => {
    const { logs, provide } = logging();
    return Effect.gen(function* () {
      const paid = yield* purse;
      const id = yield* Anvil.snapshot();
      for (const value of [1n, 2n, 3n]) yield* Tx.wait(yield* toCarol(value));
      yield* Anvil.revert(id);
      yield* Signer.Nonces.reset(alice.address);

      const next = yield* toCarol(7n);
      assert.deepStrictEqual(next.nonces, [0]);
      yield* Tx.wait(next);
      assert.strictEqual(yield* paid, 7n);
      assert.deepStrictEqual(logs, []);
    }).pipe(provide, Effect.provide(Alice), quickly);
  });
});
