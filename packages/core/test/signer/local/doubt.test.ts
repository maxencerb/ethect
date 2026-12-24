import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, type Scope } from "effect";
import { keccak256 } from "viem";
import { type Hex, RpcError, type Signer, type Transport, Tx } from "../../../src/index.ts";
import { TestClock } from "effect/testing";
import { written } from "../../harness/leaks.ts";
import * as MockPool from "../../harness/mockPool.ts";
import { sendAll } from "../../guides/failures.ts";
import { lies } from "../lies.ts";
import { Alice, alice, bob, pay } from "./kit.ts";

// The answer to a transaction is lost: it may be on its way, or never have arrived. What a program
// is told, and that it is never signed twice.

const fields = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };

type Node = ReturnType<typeof MockPool.make>;

/** Runs an effect while blocks are mined, until it is over. */
const over = <A, E, R>(node: Node, effect: Effect.Effect<A, E, R>, blocks?: number) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.result(effect));
    yield* node.until(fiber, blocks);
    assert.isDefined(fiber.pollUnsafe(), "it is not over");
    return yield* Fiber.join(fiber);
  });

const on = <A, E>(
  test: (node: Node) => Effect.Effect<A, E, Signer.Sender | Transport.Transport | Scope.Scope>,
): Effect.Effect<A, E | Signer.Error, Scope.Scope> =>
  Effect.suspend(() => {
    const node = MockPool.make();
    return test(node).pipe(Effect.provide(Alice), node.provide);
  });

const send = Tx.send(pay(bob.address), { fields });
const submit = Effect.map(
  Tx.submit(pay(bob.address), { fields }),
  (pending) => pending as Tx.Transactions,
);

const distinct = (sends: ReadonlyArray<Hex.Hex>) => [...new Set(sends)];

describe("the answer to a transaction is lost", () => {
  it.effect("and it is mined: the send ends with its receipt, and signed once", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.fates = ["lost"];
        const ended = yield* over(node, send);
        assert(ended._tag === "Success");
        assert.strictEqual(ended.success.transactionHash, keccak256(node.sends[0]!));
        assert.strictEqual(distinct(node.sends).length, 1);
      }),
    ),
  );

  // Once an answer is lost, a refusal proves nothing: another node may have the bytes.
  for (const refusal of ["exceeds block gas limit", "transaction underpriced"]) {
    it.effect(`and it never arrived ("${refusal}"): the wait sends the same bytes again`, () =>
      on((node) =>
        Effect.gen(function* () {
          node.state.fates = ["never", refusal];
          const ended = yield* over(node, send);
          assert(ended._tag === "Success");
          assert.strictEqual(ended.success.transactionHash, keccak256(node.sends[0]!));
          assert.strictEqual(node.sends.length, 3);
          assert.strictEqual(distinct(node.sends).length, 1);
        }),
      ),
    );
  }

  it.effect("and it never arrived: the next send sends it first, then takes the next nonce", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.fates = ["never", "exceeds block gas limit"];
        const first = yield* over(node, submit);
        assert(first._tag === "Success");
        assert.deepStrictEqual(first.success.nonces, [0]);
        assert.deepStrictEqual(first.success.hashes, [keccak256(node.sends[0]!)]);

        const second = yield* over(node, submit);
        assert(second._tag === "Success");
        assert.deepStrictEqual(second.success.nonces, [1]);
        const [lost, next] = distinct(node.sends);
        assert.deepStrictEqual(node.sends, [lost!, lost!, lost!, next!]);
        for (const { success } of [first, second]) {
          assert.strictEqual((yield* over(node, Tx.wait(success)))._tag, "Success");
        }
      }),
    ),
  );

  it.effect("and nobody answers any more: `Tx.submit` gives the hash after two minutes", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.always = "never";
        const fiber = yield* Effect.forkChild(submit);
        yield* node.until(fiber, 11);
        assert.isUndefined(fiber.pollUnsafe());
        yield* node.until(fiber, 3);
        const pending = yield* Fiber.join(fiber);
        assert.deepStrictEqual(pending.hashes, [keccak256(node.sends[0]!)]);
        assert.strictEqual(distinct(node.sends).length, 1);
        assert.notInclude(written(pending), alice.hex.slice(2));
      }),
    ),
  );

  it.effect("and nobody answers the wait: lost, with what to wait for again", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.always = "lost";
        const sending = yield* Effect.forkChild(Effect.flip(send));
        yield* Effect.yieldNow;
        // the bytes went out, and the node is gone
        yield* node.until(sending, 1);
        node.state.down = true;
        yield* node.until(sending);
        const lost = yield* Fiber.join(sending);
        assert.instanceOf(lost, Tx.Lost);
        assert.deepStrictEqual(
          [lost.reason._tag, lost.cause],
          ["Unanswered", MockPool.unreachable],
        );
        assert.deepStrictEqual(lost.receipts, []);
        const hash = keccak256(node.sends[0]!);
        assert.strictEqual(
          lost.message,
          `Nobody said how the transaction ${hash} ended: The node could not be reached. It may be in a block: wait for \`pending\` again before you send again`,
        );
        assert.isFalse(Tx.isOutcome(lost));
        // neither the key nor the signed bytes are in it
        assert.notInclude(written(lost), alice.hex.slice(2));
        assert.notInclude(written(lost), node.sends[0]!.slice(2));

        // the node is back: the same pending ends with the receipt
        node.state.down = false;
        node.state.always = undefined;
        const ended = yield* over(node, Tx.wait(lost.pending!));
        assert(ended._tag === "Success");
        assert.strictEqual(ended.success[0]!.transactionHash, hash);
        assert.strictEqual(distinct(node.sends).length, 1);
      }),
    ),
  );

  it.effect("and the node refuses it from then on: lost after two minutes, with its words", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.fates = ["never"];
        node.state.always = "insufficient funds for gas * price + value";
        const sending = yield* Effect.forkChild(Effect.flip(send));
        yield* node.until(sending, 11);
        assert.isUndefined(sending.pollUnsafe(), "it may still be mined");
        yield* node.until(sending, 6);
        const lost = yield* Fiber.join(sending);
        assert.instanceOf(lost, Tx.Lost);
        assert.deepStrictEqual(lost.reason, { _tag: "UnknownTransaction", nonce: 0 });
        assert.strictEqual(lost.transaction, keccak256(node.sends[0]!));
        assert.instanceOf(lost.cause, RpcError.RpcError);
        assert.include(lost.message, "refuses it: insufficient funds");
        assert.include(lost.message, "send it at its nonce: fields: { nonce: 0 }");
        assert.deepStrictEqual(lost.pending?._tag, "Transactions");
        assert.strictEqual(distinct(node.sends).length, 1);

        // signed again, it takes the nonce of the lost one: only one of the two can be mined there
        node.state.always = undefined;
        const again = yield* over(node, submit);
        assert(again._tag === "Success");
        assert.deepStrictEqual(again.success.nonces, [0]);
        assert.strictEqual((yield* over(node, Tx.wait(again.success)))._tag, "Success");
        assert.strictEqual(node.sends.at(-1), distinct(node.sends).at(-1));
      }),
    ),
  );
});

describe("the node refuses what it lost", () => {
  it.effect("and a cancellation in its place: the wait of the payment ends, with those words", () =>
    on((node) =>
      Effect.gen(function* () {
        // neither of the two arrived
        node.state.fates = ["never", "exceeds block gas limit", "never"];
        const paid = yield* over(node, submit);
        assert(paid._tag === "Success");
        node.state.always = "insufficient funds for gas * price + value";
        const fees = { maxFeePerGas: 10n ** 12n, maxPriorityFeePerGas: 10n ** 11n };
        const cancelled = yield* over(node, Tx.cancel(paid.success, { fees }));
        assert(cancelled._tag === "Success");
        const waited = yield* over(node, Tx.wait(cancelled.success));
        assert(waited._tag === "Failure");
        assert.instanceOf(waited.failure, Tx.Lost);
        assert.strictEqual(waited.failure.transaction, paid.success.hashes[0]);
        assert.include(waited.failure.message, "refuses it: insufficient funds");
        // the payment itself was never sent again
        assert.strictEqual(distinct(node.sends).length, 2);
        assert.strictEqual(node.sends.lastIndexOf(node.sends[0]!), 1);
      }),
    ),
  );

  it.effect("a send behind it fails for the same reason, names it, and signs nothing", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.fates = ["never"];
        node.state.always = "transaction underpriced";
        const first = yield* over(node, submit);
        assert(first._tag === "Success");
        const { length } = distinct(node.sends);
        const second = yield* over(node, submit);
        assert(second._tag === "Failure");
        assert(second.failure._tag === "SignerError");
        assert.strictEqual(second.failure.reason._tag, "FeeTooLow");
        assert.instanceOf(second.failure.cause, RpcError.RpcError);
        assert.include(second.failure.message, `The node lost ${first.success.hashes[0]}`);
        assert.strictEqual(distinct(node.sends).length, length);
      }),
    ),
  );
});

describe("the node takes it, and says something else each time", () => {
  for (const lie of lies) {
    it.effect(`${lie.code} ${lie.message}: signed once, and mined`, () =>
      on((node) =>
        Effect.gen(function* () {
          node.state.always = RpcError.fromWire(lie);
          const ended = yield* over(node, send);
          assert(ended._tag === "Success");
          assert.strictEqual(ended.success.transactionHash, keccak256(node.sends[0]!));
          assert.strictEqual(distinct(node.sends).length, 1);
        }),
      ),
    );
  }

  const unknown = RpcError.fromWire({ code: -32000, message: "a sentence nobody knows" });

  it.effect("in words that nobody knows: the same bytes for 3 seconds, then it is looked for", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.stuck = true;
        node.state.always = unknown;
        const sending = yield* Effect.forkChild(submit);
        yield* TestClock.adjust("2999 millis");
        assert.isUndefined(sending.pollUnsafe());
        yield* TestClock.adjust("1 millis");
        const pending = yield* Fiber.join(sending);
        assert.deepStrictEqual(pending.hashes, [keccak256(node.sends[0]!)]);
        assert.deepStrictEqual([node.sends.length, distinct(node.sends).length], [5, 1]);
        assert.strictEqual(node.count("eth_getTransactionByHash"), 1);
      }),
    ),
  );

  it.effect("and it did not take it: the refusal after 3 seconds, and the nonce is free", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.always = unknown.message;
        const sending = yield* Effect.forkChild(Effect.flip(submit));
        yield* TestClock.adjust("3 seconds");
        const refused = yield* Fiber.join(sending);
        assert.strictEqual(refused._tag, "RpcError");
        assert.strictEqual(refused.message, unknown.message);
        node.state.always = undefined;
        assert.deepStrictEqual((yield* submit).nonces, [0]);
      }),
    ),
  );

  for (const [what, then] of [
    ["a refusal that is known", "insufficient funds"],
    ["a nonce that is used", "nonce too low"],
  ] as const) {
    it.effect(`${what}, after words that nobody knows: it may have been taken`, () =>
      on((node) =>
        Effect.gen(function* () {
          // another node has it: the one that is asked does not show it
          node.state.hides = "hashes";
          node.state.stuck = true;
          node.state.fates = [unknown, then];
          const sending = yield* Effect.forkChild(submit);
          yield* TestClock.adjust("200 millis");
          const pending = yield* Fiber.join(sending);
          assert.deepStrictEqual(pending.hashes, [keccak256(node.sends[0]!)]);
        }),
      ),
    );
  }

  it.effect("a node nobody reaches counts before one whose words nobody knows", () =>
    on((node) =>
      Effect.gen(function* () {
        const both = Tx.Broadcast.of({
          send: () => Effect.raceAll([Effect.fail(unknown), Effect.fail(MockPool.unreachable)]),
        });
        const sending = yield* Effect.forkChild(
          submit.pipe(Effect.provideService(Tx.Broadcast, both)),
        );
        yield* TestClock.adjust("1 minute");
        assert.isUndefined(sending.pollUnsafe(), "it gave up");
        yield* node.until(sending);
        assert.strictEqual((yield* Fiber.join(sending)).hashes.length, 1);
      }),
    ),
  );
});

describe("a list, and a node that goes away half way", () => {
  const three = [1n, 2n, 3n].map((value) => pay(bob.address, value));

  it.effect("what is left is known: the calls behind the one in doubt", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.always = "never";
        const sending = yield* Effect.forkChild(sendAll(three, { fields }));
        yield* node.until(sending, 13);
        node.state.always = undefined;
        yield* node.until(sending);
        const { receipts, left } = yield* Fiber.join(sending);
        assert.deepStrictEqual([receipts.length, left], [1, three.slice(1)]);
      }),
    ),
  );

  it.effect("what is left is known: nothing, when the wait alone got no answer", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.stuck = true;
        const sending = yield* Effect.forkChild(sendAll(three, { fields }));
        yield* node.until(sending, 1);
        node.state.drops = 1;
        yield* node.until(sending, 2);
        assert.strictEqual(node.state.drops, 0);
        assert.strictEqual(node.count("eth_getTransactionReceipt"), 6, "it waits again");
        node.state.stuck = false;
        yield* node.until(sending);
        const { receipts, left } = yield* Fiber.join(sending);
        assert.deepStrictEqual([receipts.length, left], [3, []]);
      }),
    ),
  );

  it.effect("says what went out: the first call, that can be waited for", () =>
    on((node) =>
      Effect.gen(function* () {
        const calls = [1n, 2n, 3n, 4n, 5n].map((value) => pay(bob.address, value));
        node.state.always = "never";
        const sending = yield* Effect.forkChild(Effect.flip(Tx.send(calls, { fields })));
        yield* node.until(sending, 5);
        node.state.down = true;
        // two minutes for the first one, and not two more for each of those behind it
        yield* node.until(sending, 9);
        assert.isDefined(sending.pollUnsafe(), "it goes on");
        const partial = yield* Fiber.join(sending);
        assert.instanceOf(partial, Tx.Partial);
        assert.deepStrictEqual([partial.failedAt, partial.receipts], [1, []]);
        assert.strictEqual(partial.cause, MockPool.unreachable);
        assert.deepStrictEqual(partial.sent.hashes, [keccak256(node.sends[0]!)]);

        node.state.down = false;
        node.state.always = undefined;
        assert.strictEqual((yield* over(node, Tx.wait(partial.sent)))._tag, "Success");
        assert.strictEqual(distinct(node.sends).length, 1);
      }),
    ),
  );

  it.effect("goes on when the node is back in time", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.fates = ["never", "lost", "never"];
        const calls = [pay(bob.address, 1n), pay(bob.address, 2n)];
        const ended = yield* over(node, Tx.send(calls, { fields }));
        assert(ended._tag === "Success");
        assert.strictEqual(ended.success.length, 2);
        assert.strictEqual(distinct(node.sends).length, 2);
      }),
    ),
  );

  it.effect("a last call in doubt stops nothing: it is one to wait for", () =>
    on((node) =>
      Effect.gen(function* () {
        const calls = [pay(bob.address, 1n), pay(bob.address, 2n)];
        node.state.fates = ["taken"];
        node.state.always = "never";
        const ended = yield* over(node, Tx.submit(calls, { fields }));
        assert(ended._tag === "Success" && ended.success._tag === "Transactions");
        assert.deepStrictEqual(
          ended.success.hashes,
          distinct(node.sends).map((raw) => keccak256(raw)),
        );
        assert.strictEqual(ended.success.hashes.length, 2);
      }),
    ),
  );
});
