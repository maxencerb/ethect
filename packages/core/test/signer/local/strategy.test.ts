import { assert, describe, it } from "@effect/vitest";
import { Cause, Effect, Exit, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import { keccak256 } from "viem";
import { Signer, type Transport, TransportError, Tx } from "../../../src/index.ts";
import { simple7702 } from "../../fixtures/delegates.ts";
import { alice, bob, keyOf, pay } from "./kit.ts";
import { nonceOf, pool, send, set, valueOf } from "./pool.ts";

// A strategy of the program that fails, stops or repeats the send it was given. One payment leaves
// at most, and one that left is never told as not sent.

/** What a program does with the `send` it is given: its own strategy, with one count for the test. */
type Strategy = <A, E, R>(
  send: (nonce: number) => Effect.Effect<A, E, R>,
  count: number,
) => Effect.Effect<A, unknown, R | Transport.Transport>;

const by = (use: Strategy) =>
  Signer.privateKey(keyOf(alice), {
    nonces: { use: (_account, _chainId, count, send) => use(send, count) },
  });

const gone = new Error("The answer to COMMIT was lost");
const commitLost = Effect.fail(gone);

/** Why a submit says that nothing was sent. */
const refusal = <A, R>(sending: Effect.Effect<A, unknown, R>) =>
  Effect.map(Effect.flip(sending), (error) => {
    assert.instanceOf(error, Signer.Error);
    return error;
  });

/** What was given for the only transaction that left: its own pending. */
const isGiven = (node: ReturnType<typeof pool>, pending: Tx.Pending) => {
  assert(pending._tag === "Transactions");
  assert.deepStrictEqual(
    pending.hashes,
    node.sends.map((raw) => keccak256(raw)),
  );
  assert.deepStrictEqual(pending.nonces, node.sends.map(nonceOf));
  assert.lengthOf(node.sends, 1);
};

it.effect("by default the other nineteen sends wait for the node to take the first", () => {
  const node = pool();
  node.state.answersIn = 1_000;
  return Effect.gen(function* () {
    const all = yield* Effect.forkChild(
      Effect.forEach(
        Array.from({ length: 20 }, (_, i) => BigInt(i + 1)),
        (value) => send(set, value),
        { concurrency: 20 },
      ),
    );
    yield* TestClock.adjust("999 millis");
    assert.deepStrictEqual(node.sends.map(nonceOf), [0]);
    yield* TestClock.adjust("20 seconds");
    yield* Fiber.join(all);
    assert.deepStrictEqual(
      node.sends.map(nonceOf),
      Array.from({ length: 20 }, (_, i) => i),
    );
  }).pipe(node.provide, Effect.provide(Signer.privateKey(keyOf(alice))));
});

describe("a strategy of the program that fails", () => {
  it.effect("before it sends: a SignerError that has what it said, and nothing left", () => {
    const node = pool();
    return Effect.gen(function* () {
      const error = yield* refusal(send());
      assert.strictEqual(error.reason._tag, "Unknown");
      assert.include(error.message, "nothing was sent");
      assert(error.cause?._tag === "UnknownError");
      assert.strictEqual(error.cause.cause, gone);
      assert.deepStrictEqual(node.sends, []);
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(by(() => commitLost)));
  });

  it.effect("or is interrupted by itself: the same, since nobody stopped the program", () => {
    const node = pool();
    return Effect.gen(function* () {
      assert.include((yield* refusal(send())).message, "nothing was sent");
      assert.deepStrictEqual(node.sends, []);
    }).pipe(node.provide, Effect.provide(by(() => Effect.interrupt)));
  });

  it.effect("before it sends, with what the node said: that, as it is", () => {
    const node = pool();
    const unreachable = new TransportError.TransportError({
      reason: { _tag: "Unreachable" },
      message: "The node could not be reached",
    });
    return Effect.gen(function* () {
      assert.strictEqual(yield* Effect.flip(send()), unreachable);
    }).pipe(node.provide, Effect.provide(by(() => Effect.fail(unreachable))));
  });

  for (const [how, fails] of [
    ["fails", commitLost],
    ["dies", Effect.die(gone)],
    ["is interrupted", Effect.interrupt],
  ] as const) {
    it.effect(`and ${how} once the payment left: its pending, and a warning`, () => {
      const node = pool();
      return Effect.gen(function* () {
        isGiven(node, yield* send());
        assert.lengthOf(node.warnings(), 1);
        assert.include(node.warnings()[0], `${keccak256(node.sends[0]!)} (nonce 0) was sent`);
      }).pipe(node.provide, Effect.provide(by((send) => Effect.tap(send(0), () => fails))));
    });
  }

  it.effect("when the node refused the payment: the reason of the node, and nothing else", () => {
    const node = pool();
    node.state.refuses = () => "insufficient funds for gas * price + value";
    return Effect.gen(function* () {
      assert.strictEqual((yield* refusal(send())).reason._tag, "InsufficientFunds");
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(by((send) => send(0))));
  });

  it.effect("also when it hides that refusal, and ends well", () => {
    const node = pool();
    node.state.refuses = () => "insufficient funds for gas * price + value";
    const hiding: Strategy = (send) => Effect.catch(send(0), () => Effect.succeed("sent" as never));
    return Effect.gen(function* () {
      assert.strictEqual((yield* refusal(send())).reason._tag, "InsufficientFunds");
    }).pipe(node.provide, Effect.provide(by(hiding)));
  });

  it.effect("after the first of two calls: the second one goes, and both are given", () => {
    const node = pool();
    let next = 0;
    const failing: Strategy = (send) => Effect.andThen(send(next++), commitLost);
    return Effect.gen(function* () {
      const calls = [pay(bob.address, 1n), pay(bob.address, 2n)];
      const pending = yield* Tx.submit(calls, { fields: [set, set] });
      assert.deepStrictEqual(pending._tag === "Transactions" && pending.nonces, [0, 1]);
      assert.deepStrictEqual(node.paid(), [1n, 2n]);
      assert.lengthOf(node.warnings(), 2);
    }).pipe(node.provide, Effect.provide(by(failing)));
  });

  it.effect("after an account delegated: it was told of the two nonces", () => {
    const node = pool();
    const counts: Array<number> = [];
    const failing: Strategy = (send, count) => {
      counts.push(count);
      return Effect.andThen(send(0), commitLost);
    };
    return Effect.gen(function* () {
      const sending = Tx.submit(pay(bob.address, 1n), { fields: set });
      isGiven(node, yield* sending.pipe(Tx.delegate(simple7702.address)));
      assert.deepStrictEqual(counts, [2]);
    }).pipe(node.provide, Effect.provide(by(failing)));
  });
});

describe("a strategy of the program that stops the send", () => {
  /** Gives the send up after five seconds, and does `then`. */
  const hurried =
    (then: Strategy): Strategy =>
    (send, count) =>
      Effect.timeoutOrElse(send(0), {
        duration: "5 seconds",
        orElse: () => then(send, count),
      });
  /** A node that has the payment, and does not say so for a minute. */
  const slow = () => {
    const node = pool();
    node.state.answersIn = 60_000;
    return node;
  };
  const submitted = Effect.gen(function* () {
    const sending = yield* Effect.forkChild(send());
    yield* TestClock.adjust("10 seconds");
    return yield* Fiber.join(sending);
  });

  it.effect("when the payment has left: its pending, and a warning that it may be mined", () => {
    const node = slow();
    return Effect.gen(function* () {
      isGiven(node, yield* submitted);
      assert.lengthOf(node.warnings(), 1);
      assert.include(node.warnings()[0], "it may be mined");
    }).pipe(node.provide, Effect.provide(by(hurried(() => commitLost))));
  });

  it.effect("and runs it again at the next nonce: nothing else leaves", () => {
    const node = slow();
    return Effect.gen(function* () {
      isGiven(node, yield* submitted);
    }).pipe(node.provide, Effect.provide(by(hurried((send) => send(1)))));
  });

  /** The payment, whose bytes are saved before they leave: that takes a minute, the first time. */
  const saved = Effect.suspend(() => {
    let isSlow = true;
    const onSigned = () => {
      const saving = isSlow ? Effect.sleep("1 minute") : Effect.void;
      isSlow = false;
      return saving;
    };
    return Tx.submit(pay(bob.address, 1n), { fields: set, onSigned });
  });

  it.effect("before it left, and runs it again: it is sent once", () => {
    const node = pool();
    return Effect.gen(function* () {
      const sending = yield* Effect.forkChild(saved);
      yield* TestClock.adjust("2 minutes");
      isGiven(node, yield* Fiber.join(sending));
      assert.deepStrictEqual(node.sends.map(nonceOf), [1]);
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(by(hurried((send) => send(1)))));
  });

  it.effect("fails while a fiber of its own still sends: nothing leaves after that", () => {
    const node = pool();
    const beside: Strategy = (send) =>
      Effect.andThen(Effect.forkDetach(send(0)), Effect.delay(commitLost, "1 second"));
    return Effect.gen(function* () {
      const sending = yield* Effect.forkChild(refusal(saved));
      yield* TestClock.adjust("2 minutes");
      assert.include((yield* Fiber.join(sending)).message, "nothing was sent");
      assert.deepStrictEqual(node.sends, []);
    }).pipe(node.provide, Effect.provide(by(beside)));
  });

  it.effect("is over, and a fiber it left behind sends nothing later", () => {
    const node = pool();
    return Effect.gen(function* () {
      const queue = yield* Queue.unbounded<Effect.Effect<unknown>>();
      const worker: Strategy = (send) =>
        Effect.contextWith((context) =>
          Effect.andThen(
            Queue.offer(queue, Effect.exit(Effect.provideContext(send(0), context as never))),
            commitLost,
          ),
        );
      let signed = 0;
      const onSigned = () => Effect.sync(() => signed++);
      const submitting = Tx.submit(pay(bob.address, 1n), { fields: set, onSigned });
      yield* refusal(submitting.pipe(Effect.provide(by(worker))));
      const late = yield* Queue.take(queue);
      assert.isTrue(Exit.isFailure((yield* late) as Exit.Exit<unknown>));
      assert.strictEqual(signed, 0);
      assert.deepStrictEqual(node.sends, []);
    }).pipe(node.provide);
  });

  it.effect("the program stops it between the two: one payment left, and none after it", () => {
    const node = pool();
    const waiting: Strategy = (send) => Effect.tap(send(0), () => Effect.never);
    return Effect.gen(function* () {
      const sending = yield* Effect.forkChild(send());
      yield* TestClock.adjust(1);
      yield* Fiber.interrupt(sending);
      const exit = yield* Fiber.await(sending);
      assert(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
      assert.lengthOf(node.sends, 1);
    }).pipe(node.provide, Effect.provide(by(waiting)));
  });

  it.effect("a time limit ends between the two: TxLost, with the pending", () => {
    const node = pool();
    const waiting: Strategy = (send) => Effect.tap(send(0), () => Effect.never);
    return Effect.gen(function* () {
      const fields = set;
      const sending = yield* Effect.forkChild(
        Effect.flip(Tx.submit(pay(bob.address, 1n), { fields, timeout: "5 seconds" })),
      );
      yield* TestClock.adjust("5 seconds");
      const lost = yield* Fiber.join(sending);
      assert(lost._tag === "TxLost" && lost.pending !== undefined);
      isGiven(node, lost.pending);
    }).pipe(node.provide, Effect.provide(by(waiting)));
  });
});

describe("a strategy of the program that runs the send twice", () => {
  const twice: Record<string, Strategy> = {
    "one after the other": (send) => Effect.andThen(send(0), send(1)),
    "at the same nonce, as a transaction of a database that is run again": (send) =>
      Effect.retry(
        Effect.tap(send(0), () => commitLost),
        { times: 2 },
      ),
    "at the same time": (send) =>
      Effect.map(Effect.all([send(0), send(1)], { concurrency: "unbounded" }), ([first]) => first),
  };
  for (const [how, use] of Object.entries(twice)) {
    it.effect(`${how}: one payment leaves`, () => {
      const node = pool();
      node.state.answersIn = 100;
      return Effect.gen(function* () {
        const sending = yield* Effect.forkChild(send());
        yield* TestClock.adjust("1 second");
        isGiven(node, yield* Fiber.join(sending));
      }).pipe(node.provide, Effect.provide(by(use)));
    });
  }

  it.effect("the second run gives what the first gave, and waits for it", () => {
    const node = pool();
    const given: Array<unknown> = [];
    const signed: Array<number> = [];
    const both: Strategy = (send) => {
      const run = (nonce: number) =>
        Effect.tap(send(nonce), (one) => Effect.sync(() => given.push(one)));
      return Effect.map(Effect.all([run(0), run(1)], { concurrency: "unbounded" }), ([one]) => one);
    };
    // the bytes are saved before they leave: the second run comes in between
    const onSigned = ({ nonce }: Signer.Signed) =>
      Effect.delay(
        Effect.sync(() => signed.push(nonce)),
        "1 second",
      );
    return Effect.gen(function* () {
      const submitting = Tx.submit(pay(bob.address, 1n), { fields: set, onSigned });
      const sending = yield* Effect.forkChild(submitting);
      yield* TestClock.adjust("10 seconds");
      isGiven(node, yield* Fiber.join(sending));
      assert.lengthOf(given, 2);
      assert.strictEqual(given[0], given[1]);
      assert.deepStrictEqual(signed, [0]);
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(by(both)));
  });

  it.effect("once the first was refused: the second goes, at its own nonce", () => {
    const node = pool();
    node.state.refuses = (raw) => (nonceOf(raw) === 0 ? "transaction underpriced" : undefined);
    const next: Strategy = (send) => Effect.catch(send(0), () => send(1));
    return Effect.gen(function* () {
      const pending = yield* send(set, 5n);
      assert.deepStrictEqual(pending.nonces, [1]);
      assert.deepStrictEqual([...node.has.values()].map(valueOf), [5n]);
    }).pipe(node.provide, Effect.provide(by(next)));
  });
});

it.effect(
  "a strategy of the program that never runs the send: nothing was sent, and it is said",
  () => {
    const node = pool();
    return Effect.gen(function* () {
      const error = yield* refusal(send());
      assert.include(error.message, "never ran `send`");
      assert.deepStrictEqual(node.sends, []);
    }).pipe(node.provide, Effect.provide(by(() => Effect.succeed("sent" as never))));
  },
);

it.effect("the strategies of the library fail with what the node said", () => {
  const node = pool();
  node.state.refuses = () => "transaction underpriced";
  const failing = Signer.Nonces.serial.use(alice.address, 31337, 1, () => commitLost);
  return Effect.gen(function* () {
    assert.strictEqual((yield* refusal(send())).reason._tag, "FeeTooLow");
    assert.strictEqual(yield* Effect.flip(failing), gone);
  }).pipe(node.provide, Effect.provide(Signer.privateKey(keyOf(alice))));
});
