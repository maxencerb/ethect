import { assert } from "@effect/vitest";
import { Effect, Fiber, Logger } from "effect";
import { type RpcError, Signer, Tx } from "../../../src/index.ts";
import { Anvil, Eth } from "../../../src/rpc.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Chain from "../../harness/chain.ts";
import * as Counting from "../../harness/counting.ts";
import { quickly } from "../../tx/kit.ts";
import { Alice, alice, bob, mined, pay, receipts, sent, submit } from "./kit.ts";

// What a node forgets of an account, on a real one: a reorg, a drop, another program on the key.

/** Keeps what is logged at a warning. */
const logging = () => {
  const logs: Array<string> = [];
  const keep = Logger.map(Logger.formatLogFmt, (line) => {
    if (line.includes("level=WARN")) logs.push(line);
  });
  return { logs, provide: Effect.provide(Logger.layer([keep])) };
};

const send = (fields: Tx.Fields = {}) => sent(alice.address, [pay(bob.address)], { fields });

anvil("what the node forgot of a local signer", (it) => {
  it.effect("a reorg that loses a transaction: it is sent again, and both are mined", () => {
    const { logs, provide } = logging();
    return Effect.gen(function* () {
      const first = yield* send();
      yield* receipts(first);
      yield* Chain.reorg(1);
      assert.isNull(yield* Eth.getTransactionReceipt(first.hashes[0]!));
      assert.strictEqual(yield* mined(alice.address), 0);

      const second = yield* send();
      assert.deepStrictEqual(second.nonces, [1]);
      // the same transaction, by the same hash
      yield* Effect.forEach([first, second], receipts);
      assert.strictEqual(yield* mined(alice.address), 2);
      assert.strictEqual(logs.length, 1);
      assert.include(logs[0], first.hashes[0]!);
    }).pipe(provide, Effect.provide(Alice));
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
    const { logs, provide } = logging();
    return Effect.gen(function* () {
      yield* Chain.automine(false);
      const pendings = [yield* send(), yield* send(), yield* send()];
      yield* Chain.drop(pendings[1]!.hashes[0]!);
      pendings.push(yield* send());
      assert.deepStrictEqual(
        pendings.flatMap(({ nonces }) => nonces),
        [0, 1, 2, 3],
      );
      yield* Chain.mine();
      yield* Effect.forEach(pendings, receipts);
      assert.isAtLeast(logs.length, 1);
      assert.include(logs[0], pendings[1]!.hashes[0]!);
    }).pipe(provide, Effect.provide(Alice));
  });

  it.effect(
    "a reorg while a wait runs: the wait has it sent again, and ends on its receipt",
    () => {
      const { logs, provide } = logging();
      return Effect.gen(function* () {
        const first = yield* send();
        yield* receipts(first);
        const waiting = yield* Effect.forkChild(Tx.wait(first, { confirmations: 3 }));
        yield* Chain.reorg(1);
        // nothing else is sent: mining goes on until the wait has what it wants
        const mining = yield* Effect.forkChild(
          Effect.forever(Effect.andThen(Chain.mine(), Effect.sleep("20 millis"))),
        );
        const [receipt] = yield* Fiber.join(waiting);
        yield* Fiber.interrupt(mining);
        assert.strictEqual(receipt!.transactionHash, first.hashes[0]);
        assert.isAbove(Number(receipt!.blockNumber), 1);
        assert.strictEqual(logs.length, 1);
      }).pipe(provide, Effect.provide(Alice), quickly);
    },
  );

  it.effect("a transaction the account cannot pay for any more: MissingNonce, then a reset", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const first = yield* send();
      yield* Chain.drop(first.hashes[0]!);
      yield* Anvil.setBalance(alice.address, 0n);
      const error = yield* Effect.flip(
        submit(alice.address, [pay(bob.address)], { fields: { gas: 21_000n } }),
      );
      assert.instanceOf(error, Signer.Error);
      const { reason, nonce, cause, message } = error as Signer.Error;
      assert.deepStrictEqual([reason, nonce], ["MissingNonce", 0]);
      assert.include(message, first.hashes[0]!);
      assert.match((cause as RpcError.RpcError).message, /insufficient funds/i);

      yield* Anvil.setBalance(alice.address, 10n ** 18n);
      yield* Signer.Nonces.reset(alice.address);
      const next = yield* send({ gas: 21_000n });
      assert.deepStrictEqual(next.nonces, [0]);
      yield* Chain.mine();
      yield* receipts(next);
    }).pipe(Effect.provide(Alice)),
  );
});

anvil("another program on the key of a local signer", (it) => {
  /** What the other program does: the node has the account unlocked. */
  const elsewhere = Eth.sendTransaction({ from: alice.address, to: bob.address, value: 2n });

  it.effect("its transactions are counted: the next nonce is past them", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      yield* send();
      yield* elsewhere;
      yield* elsewhere;
      assert.deepStrictEqual((yield* send()).nonces, [3]);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("one of them is dropped: MissingNonce names it, and a send at it frees the rest", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const first = yield* send();
      const other = yield* elsewhere;
      const third = yield* send();
      assert.deepStrictEqual(third.nonces, [2]);
      // the node drops what waited behind it too
      yield* Chain.drop(other);

      const error = yield* Effect.flip(submit(alice.address, [pay(bob.address)]));
      assert.instanceOf(error, Signer.Error);
      assert.deepStrictEqual(
        [(error as Signer.Error).reason, (error as Signer.Error).nonce],
        ["MissingNonce", 1],
      );

      const filled = yield* send({ nonce: 1 });
      const next = yield* send();
      assert.deepStrictEqual(next.nonces, [3]);
      yield* Chain.mine();
      yield* Effect.forEach([first, filled, third, next], receipts);
      assert.strictEqual(yield* mined(alice.address), 4);
    }).pipe(Effect.provide(Alice)),
  );
});
