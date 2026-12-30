import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Redacted, References } from "effect";
import { TestClock } from "effect/testing";
import { keccak256, parseTransaction } from "viem";
import { type Hash, type Hex, RpcError, Signer, TransportError, Tx } from "../../../src/index.ts";
import type * as Signature from "../../../src/crypto/Signature.ts";
import * as Lookout from "../../../src/internal/lookout.ts";
import * as Counter from "../../../src/signer/local/counter.ts";
import { ofDigests, sending } from "../../../src/signer/local/digests.ts";
import * as Look from "../../../src/signer/local/look.ts";
import { signatures } from "../../../src/signer/local/privateKey.ts";
import { written } from "../../harness/leaks.ts";
import { Alice, alice, ANVIL, bob, carol, keyOf, pay, sent, submit } from "./kit.ts";
import { simple7702 } from "../../fixtures/delegates.ts";
import { instead, nonceOf, open, pool, send, set, valueOf } from "./pool.ts";

// What a signer keeps of what it sent, and does about what the node has lost, on a node a test
// writes: what is asked, what is sent again, and what never is.

/** How a send ends, once the time it may look again for is over. */
const outcome = <A, E, R>(sending: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.exit(sending));
    yield* TestClock.adjust("3 seconds");
    return yield* Fiber.join(fiber);
  });

/** The failure of a send that finds a nonce nothing is at. */
const missing = (sending: Effect.Effect<unknown, unknown, any>) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(yield* outcome(sending));
    assert.instanceOf(error, Signer.Error);
    return error as Signer.Error;
  });

const refused = (fields: Tx.Fields = open) =>
  Effect.flip(submit(alice.address, [pay(bob.address)], { fields }));

/** What a wait tells the signer once it is over. */
const told = (hash: Hash.Hash, became: Lookout.Over["became"], nonce?: number, by?: Hash.Hash) =>
  Lookout.tell({ hash, nonce, became, by }, nonce === undefined ? undefined : alice.address);

/** The look a wait has done at each head. */
const waits = Effect.andThen(Lookout.look(alice.address), TestClock.adjust(1));
/** The same, as many times, ten seconds apart. */
const looks = (times: number) =>
  Effect.repeat(Effect.andThen(TestClock.adjust("10 seconds"), waits), { times: times - 1 });

describe("the nonce of an authorization", () => {
  /** One that delegates, at nonces 0 and 1, and one above it. Then something is at nonce 0. */
  const behind = (node: ReturnType<typeof pool>, mined: number) =>
    Effect.gen(function* () {
      yield* Tx.submit(pay(bob.address, 1n), { fields: set }).pipe(Tx.delegate(simple7702.address));
      assert.deepStrictEqual((yield* send(set, 2n)).nonces, [2]);
      yield* TestClock.adjust("10 seconds");
      Object.assign(node.state, { count: 1, mined });
    });

  it.effect("is asked about where the count of the node stops, and nowhere else", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* behind(node, 0);
      // a node that counts without its pool: nothing is known of nonce 0 either
      node.state.count = 0;
      const asked = yield* node.asks(send(open, 3n));
      assert.lengthOf(
        asked.filter((method) => method === "eth_getTransactionCount"),
        1,
      );
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is free once another program's transaction is mined in the place of ours", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* behind(node, 1);
      assert.deepStrictEqual((yield* send(open, 3n)).nonces, [1]);
      node.state.count = 3;
      assert.deepStrictEqual((yield* send(open, 4n)).nonces, [3]);
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("and a wait warns, when no send comes to take it", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* behind(node, 1);
      yield* waits;
      yield* TestClock.adjust("10 seconds");
      yield* waits;
      assert.lengthOf(node.warnings(), 1);
      assert.include(node.warnings()[0], "Nothing is at nonce 1 of");
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is not while the transaction it is in waits: the node counts that one alone", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* behind(node, 0);
      assert.deepStrictEqual((yield* send(open, 3n)).nonces, [3]);
      yield* TestClock.adjust("10 seconds");
      yield* waits;
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("what a send asks about the nonces", () => {
  it.effect("nothing when every field is set, but every ten seconds, beside the send", () => {
    const node = pool();
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* node.asks(send()), [
        "eth_chainId",
        "eth_getTransactionCount",
        "eth_sendRawTransaction",
      ]);
      assert.deepStrictEqual(yield* node.asks(send()), ["eth_sendRawTransaction"]);
      yield* TestClock.adjust("9999 millis");
      assert.deepStrictEqual(yield* node.asks(send()), ["eth_sendRawTransaction"]);
      yield* TestClock.adjust("1 millis");
      const late = yield* node.asks(Effect.andThen(send(), TestClock.adjust(1)));
      assert.deepStrictEqual(late, ["eth_sendRawTransaction", "eth_getTransactionCount"]);
      assert.deepStrictEqual(yield* node.asks(send()), ["eth_sendRawTransaction"]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("the count, beside what it asks anyway", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(open);
      const asked = yield* node.asks(send(open));
      assert.deepStrictEqual(asked.toSorted(), [
        "eth_estimateGas",
        "eth_getTransactionCount",
        "eth_sendRawTransaction",
      ]);
      assert.strictEqual(asked.at(-1), "eth_sendRawTransaction");
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("nothing when its nonce is set and nothing waits below it", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      const asked = yield* node.asks(send({ ...open, nonce: 1 }));
      assert.deepStrictEqual(asked, ["eth_estimateGas", "eth_sendRawTransaction"]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("one look, however many send at once", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      yield* node.forget(0);
      node.state.countsIn = 100;
      const sending = yield* Effect.forkChild(
        node.asks(Effect.all([send(open), send(open), send(open)], { concurrency: "unbounded" })),
      );
      yield* TestClock.adjust("100 millis");
      const asked = yield* Fiber.join(sending);
      assert.strictEqual(asked.filter((method) => method === "eth_getTransactionCount").length, 1);
      assert.deepStrictEqual(node.sends.map(nonceOf), [0, 0, 1, 2, 3]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect(
    "a node that does not count fails the send, but not one that has nothing to ask",
    () => {
      const node = pool();
      return Effect.gen(function* () {
        yield* send();
        node.state.count = -1;
        assert.strictEqual((yield* refused())._tag, "TransportError");
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual((yield* send()).nonces, [1]);
        yield* TestClock.adjust("10 seconds");
        assert.deepStrictEqual(node.logs, []);
      }).pipe(node.provide, Effect.provide(Alice));
    },
  );
});

describe("a transaction the node lost", () => {
  it.effect("is sent again before the next one, the same bytes, in one line at debug", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* sent(alice.address, [pay(bob.address), pay(bob.address)], {
        fields: set,
      });
      const [a, b] = node.sends;
      yield* node.forget(0, 1);
      assert.deepStrictEqual((yield* send(open)).nonces, [2]);
      assert.deepStrictEqual(node.sends.slice(0, 4), [a!, b!, a!, b!]);
      assert.strictEqual(nonceOf(node.sends[4]!), 2);
      assert.strictEqual(node.logs.length, 1);
      assert.include(node.logs[0], "level=DEBUG");
      for (const hash of hashes) assert.include(node.logs[0], hash);
    }).pipe(
      node.provide,
      Effect.provideService(References.MinimumLogLevel, "Debug"),
      Effect.provide(Alice),
    );
  });

  it.effect("is found within ten seconds by sends that ask nothing, beside the send", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      const [first] = node.sends;
      yield* node.forget(0);
      yield* send();
      yield* TestClock.adjust(1);
      assert.deepStrictEqual(node.sends.slice(0, 3).map(nonceOf), [0, 1, 0]);
      assert.strictEqual(node.sends[2], first);
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  for (const words of ["already known", "nonce too low", "replacement transaction underpriced"]) {
    it.effect(`"${words}": the node has something there, and the next one is looked at`, () => {
      const node = pool();
      return Effect.gen(function* () {
        yield* send();
        yield* send();
        // it counts without its pool, and nonce 1 is gone from it
        node.state.count = 0;
        yield* node.forget(1);
        node.state.refuses = (raw) => (nonceOf(raw) === 0 ? words : undefined);
        assert.deepStrictEqual((yield* send(open)).nonces, [2]);
        assert.deepStrictEqual(node.sends.map(nonceOf), [0, 1, 0, 1, 2]);
        assert.deepStrictEqual(node.warnings(), []);
      }).pipe(node.provide, Effect.provide(Alice));
    });
  }

  it.effect("something else was mined at its nonce: no line says that it was sent again", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      node.state.count = 0;
      yield* TestClock.adjust("10 seconds");
      node.state.refuses = (raw) => (nonceOf(raw) === 0 ? "nonce too low" : undefined);
      yield* send(open);
      assert.deepStrictEqual(node.sends.map(nonceOf), [0, 0, 1]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(
      node.provide,
      Effect.provideService(References.MinimumLogLevel, "Debug"),
      Effect.provide(Alice),
    );
  });

  it.effect("is mined, says the node: the next look does not send it again", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      node.state.count = 0;
      yield* TestClock.adjust("10 seconds");
      node.state.refuses = (raw) => (nonceOf(raw) === 0 ? "nonce too low" : undefined);
      yield* send(open);
      yield* send(open);
      assert.strictEqual(node.sends.filter((raw) => nonceOf(raw) === 0).length, 2);
      assert.strictEqual((yield* Counter.of(alice.address, ANVIL)).floor, 1);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is mined, says the node, and a reorg loses it: it is sent again", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      node.state.count = 0;
      yield* TestClock.adjust("10 seconds");
      // a block came between the count and the bytes
      node.state.refuses = (raw) => (nonceOf(raw) === 0 ? "nonce too low" : undefined);
      assert.deepStrictEqual((yield* send(open)).nonces, [1]);
      Object.assign(node.state, { count: undefined, refuses: () => undefined });
      yield* node.forget(0);
      assert.deepStrictEqual((yield* send(open)).nonces, [2]);
      assert.deepStrictEqual(node.sends.map(nonceOf), [0, 0, 1, 0, 1, 2]);
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  for (const [code, message] of [
    [-32005, "too many requests"],
    [-32000, "execution aborted (timeout = 5s)"],
    [-32603, "internal error"],
  ] as const) {
    it.effect(`"${message}" says nothing of it: the send fails with that`, () => {
      const node = pool();
      const busy = RpcError.fromWire({ code, message });
      return Effect.gen(function* () {
        yield* send();
        yield* node.forget(0);
        node.state.refuses = () => busy;
        assert.strictEqual(yield* refused(), busy);
        node.state.refuses = () => undefined;
        assert.deepStrictEqual((yield* send(set)).nonces, [1]);
        assert.deepStrictEqual(node.sends.map(nonceOf), [0, 0, 0, 1]);
      }).pipe(node.provide, Effect.provide(Alice));
    });
  }

  it.effect("the node was never given it: what is above it is looked at", () => {
    const node = pool();
    const relay = Tx.Broadcast.of({ send: (raw) => Effect.sync(() => keccak256(raw)) });
    return Effect.gen(function* () {
      yield* send().pipe(Effect.provideService(Tx.Broadcast, relay));
      yield* send();
      yield* node.forget(1);
      assert.deepStrictEqual((yield* send(open)).nonces, [2]);
      assert.deepStrictEqual(node.sends.map(nonceOf), [1, 1, 2]);
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("one that is on its way is not lost, however long the node takes", () => {
    const node = pool();
    const Fast = Signer.privateKey(keyOf(alice), {
      nonces: Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }),
    });
    return Effect.gen(function* () {
      yield* send();
      node.state.count = 1;
      node.state.answersIn = 20_000;
      const first = yield* Effect.forkChild(send());
      yield* TestClock.adjust(1);
      node.state.answersIn = 0;
      assert.deepStrictEqual((yield* send(open)).nonces, [2]);
      assert.deepStrictEqual(node.sends.map(nonceOf), [0, 1, 2]);
      yield* TestClock.adjust("20 seconds");
      assert.deepStrictEqual((yield* Fiber.join(first)).nonces, [1]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Fast));
  });

  it.effect("is sent again before the next one is signed, when the counter is in doubt", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      Counter.doubt(yield* Counter.of(alice.address, ANVIL));
      yield* node.forget(0);
      // with nothing to ask of the node but that
      assert.deepStrictEqual((yield* send()).nonces, [1]);
      assert.deepStrictEqual(node.sends.map(nonceOf), [0, 0, 1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("sixty-four nonces below what is mined are kept, and none before them", () => {
    const node = pool();
    return Effect.gen(function* () {
      for (let nonce = 0; nonce < 80; nonce++) yield* send();
      // it reads the count, 80, and what is below 16 is forgotten
      node.state.mined = 80;
      yield* send(open);
      yield* node.forget(...Array.from({ length: 81 }, (_, nonce) => nonce).slice(16));
      const from = node.sends.length;
      yield* send(open);
      assert.deepStrictEqual(
        node.sends.slice(from).map(nonceOf),
        Array.from({ length: 66 }, (_, index) => 16 + index),
      );
      yield* node.forget(15);
      yield* send(open);
      // known to be used, and nothing is left to send there
      yield* TestClock.adjust("3 seconds");
      assert.include(node.warnings().join(), "The node expects nonce 15");
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("the first of seventy that wait is still kept: it is sent again", () => {
    const node = pool();
    return Effect.gen(function* () {
      for (let nonce = 0; nonce < 70; nonce++) yield* send(set, 1000n);
      yield* send(open);
      yield* node.forget(0);
      yield* send(open);
      assert.strictEqual(node.paid().length, 72);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("what a node that counts without its pool has is not sent again at each send", () => {
    const node = pool();
    return Effect.gen(function* () {
      for (let nonce = 0; nonce < 5; nonce++) yield* send();
      node.state.count = 0;
      yield* TestClock.adjust("9999 millis");
      yield* send(open);
      assert.strictEqual(node.sends.length, 6);
      yield* TestClock.adjust(1);
      yield* send(open);
      // the five it has had for ten seconds, once each
      assert.deepStrictEqual(node.sends.slice(6).map(nonceOf), [0, 1, 2, 3, 4, 6]);
      yield* send(open);
      assert.strictEqual(node.sends.length, 13);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("a payment that is over", () => {
  it.effect("what replaced it is sent again, never the payment", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      yield* send(instead(0), 0n);
      yield* node.forget(0);
      yield* send(open, 1n);
      assert.deepStrictEqual(node.paid(), [0n, 1n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("nor when its cancellation was cut short, and the node lost both", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      node.state.answersIn = 60_000;
      const cancelling = yield* Effect.forkChild(send(instead(0), 0n));
      yield* TestClock.adjust(1);
      yield* Fiber.interrupt(cancelling);
      node.state.answersIn = 0;
      yield* node.forget(0);
      yield* send(open, 1n);
      assert.deepStrictEqual(node.paid(), [1n]);
      assert.isFalse(node.sends.slice(2).some((raw) => valueOf(raw) === 1000n));
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("nor when a look was asking for it again as its cancellation left", () => {
    const node = pool();
    const payments = () => node.sends.filter((raw) => valueOf(raw) === 1000n).length;
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      yield* node.forget(0);
      node.state.refuses = () => "words that nobody knows";
      const looking = yield* Effect.forkChild(send(open, 1n));
      yield* TestClock.adjust(1);
      const asked = payments();
      assert.strictEqual(asked, 2);
      Object.assign(node.state, { refuses: () => undefined, answersIn: 60_000 });
      const cancelling = yield* Effect.forkChild(send(instead(0), 0n));
      yield* TestClock.adjust("5 seconds");
      assert.strictEqual(payments(), asked);
      yield* Fiber.interrupt(looking);
      yield* Fiber.interrupt(cancelling);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("one whose replacement was refused is still the one that is wanted", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      node.state.refuses = () => "transaction underpriced";
      assert.isTrue(Exit.isFailure(yield* Effect.exit(send(instead(0), 0n))));
      node.state.refuses = () => undefined;
      yield* node.forget(0);
      yield* send(open, 1n);
      assert.deepStrictEqual(node.paid(), [1000n, 1n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a wait saw another transaction take its nonce: neither is used again", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      yield* told(hashes[0]!, "outrun", 0);
      // signed again, as the wait said, then a reorg loses both blocks
      yield* send(open, 1000n);
      yield* node.forget(0, 1);
      const third = yield* send(open, 1n);
      assert.deepStrictEqual(third.nonces, [2]);
      assert.isFalse(node.has.has(0));
      // whatever comes back at nonce 0, the payment is made once
      yield* send(instead(0), 0n);
      yield* send(open, 2n);
      assert.deepStrictEqual(node.paid(), [0n, 1000n, 1n, 2n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a wait lost it: signed again, it has the same nonce, and only one can be paid", () => {
    const node = pool();
    return Effect.gen(function* () {
      const [first, second] = [yield* send(set, 1000n), yield* send(set, 5n)];
      yield* node.forget(0, 1);
      yield* told(first.hashes[0]!, "lost");
      // with every field set and something of ours above it too
      const again = yield* send(set, 1000n);
      assert.deepStrictEqual(again.nonces, first.nonces);
      yield* send(open, 1n);
      assert.deepStrictEqual(node.paid(), [1000n, 5n, 1n]);
      assert.deepStrictEqual(second.nonces, [1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a reorg lost it with one above that had reverted: no nonce is left out", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(set, 1n);
      const [second, third] = [yield* send(set, 2n), yield* send(set, 3n)];
      yield* told(third.hashes[0]!, "outrun", 2);
      node.has.delete(1);
      node.has.delete(2);
      yield* told(second.hashes[0]!, "lost", 1);
      const again = [yield* send(set, 4n), yield* send(set, 5n)];
      assert.deepStrictEqual(
        again.map(({ nonces }) => nonces),
        [[1], [2]],
      );
      assert.deepStrictEqual(node.paid(), [1n, 4n, 5n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect(
    "given back, then two are sent there, and one is refused: it is not given again",
    () => {
      const node = pool();
      return Effect.gen(function* () {
        const { hashes } = yield* send(set, 1n);
        node.has.delete(0);
        yield* told(hashes[0]!, "lost", 0);
        node.state.refuses = (raw) => (valueOf(raw) === 2n ? "transaction underpriced" : undefined);
        node.state.answersIn = 1000;
        const refusal = yield* Effect.forkChild(Effect.exit(send({ ...set, nonce: 0 }, 2n)));
        yield* TestClock.adjust(500);
        const accepted = yield* Effect.forkChild(send({ ...set, nonce: 0 }, 3n));
        yield* TestClock.adjust("2 seconds");
        assert.isTrue(Exit.isFailure(yield* Fiber.join(refusal)));
        yield* Fiber.join(accepted);
        node.state.answersIn = 0;
        assert.deepStrictEqual((yield* send(set, 4n)).nonces, [1]);
        assert.deepStrictEqual(node.paid(), [3n, 4n]);
      }).pipe(node.provide, Effect.provide(Alice));
    },
  );

  it.effect("a wait lost what was replaced here: the replacement stays", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      yield* send(instead(0), 1000n);
      yield* told(hashes[0]!, "lost");
      yield* node.forget(0);
      assert.deepStrictEqual((yield* send(open, 1n)).nonces, [1]);
      assert.deepStrictEqual(node.paid(), [1000n, 1n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  const forgetting = {
    "a wait lost it": (hash: Hash.Hash) => told(hash, "lost"),
    "the chain was taken back": () => Signer.Nonces.reset(alice.address),
  };
  for (const [name, forgets] of Object.entries(forgetting)) {
    it.effect(`${name} while a replacement was on its way, which is refused`, () => {
      const node = pool();
      return Effect.gen(function* () {
        const { hashes } = yield* send(set, 1000n);
        const counter = yield* Counter.of(alice.address, ANVIL);
        const refusing = Effect.andThen(forgets(hashes[0]!), Effect.fail("not signed"));
        yield* Effect.exit(Counter.at(counter, 0, () => refusing));
        yield* node.forget(0);
        yield* send(open, 1n);
        assert.deepStrictEqual(node.paid(), [1n]);
      }).pipe(node.provide, Effect.provide(Alice));
    });
  }

  it.effect("a wait lost it while a replacement is on its way: that one has the nonce", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      node.state.answersIn = 1000;
      const replacing = yield* Effect.forkChild(send(instead(0), 1000n));
      yield* TestClock.adjust(1);
      yield* told(hashes[0]!, "lost");
      node.state.answersIn = 0;
      assert.deepStrictEqual((yield* send(set, 1n)).nonces, [1]);
      yield* TestClock.adjust("1 second");
      yield* Fiber.join(replacing);
      assert.deepStrictEqual(node.paid(), [1000n, 1n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a wait saw one of another program mined: its nonce is not used again", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      yield* told(`0x${"02".repeat(32)}`, "mined", 1);
      // the node that counts has not seen it
      assert.deepStrictEqual((yield* send(open)).nonces, [2]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect(
    "mined, then lost by a reorg: it is sent again, as nothing says it is not wanted",
    () => {
      const node = pool();
      return Effect.gen(function* () {
        const { hashes } = yield* send(set, 1000n);
        yield* told(hashes[0]!, "mined", 0);
        yield* node.forget(0);
        yield* send(open, 1n);
        assert.deepStrictEqual(node.paid(), [1000n, 1n]);
      }).pipe(node.provide, Effect.provide(Alice));
    },
  );

  it.effect(
    "a wait lost it while a look sends the one below it again: it is not sent again",
    () => {
      const node = pool();
      return Effect.gen(function* () {
        yield* send(set, 1n);
        const second = yield* send(set, 2n);
        yield* node.forget(0, 1);
        node.sends.length = 0;
        node.state.answersIn = 2_000;
        const looking = yield* Effect.forkChild(Look.look(yield* Counter.of(alice.address, ANVIL)));
        yield* TestClock.adjust("1 second");
        yield* told(second.hashes[0]!, "lost", 1);
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(looking);
        assert.deepStrictEqual(node.sends.map(valueOf), [1n]);
      }).pipe(node.provide, Effect.provide(Alice));
    },
  );

  it.effect("only the account that sent it is told", () => {
    const node = pool();
    const Carol = Signer.privateKey(keyOf(carol));
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      const first = sent(carol.address, [pay(bob.address, 2n)], { fields: set });
      node.has.clear();
      yield* Effect.provide(first, Carol);
      yield* TestClock.adjust("10 seconds");
      // alice's nonce 0 is used, and carol has one too
      yield* told(hashes[0]!, "outrun", 0);
      node.has.clear();
      const second = sent(carol.address, [pay(bob.address, 3n)], { fields: open });
      assert.deepStrictEqual((yield* Effect.provide(second, Carol)).nonces, [1]);
      assert.deepStrictEqual(node.sends.slice(2).map(valueOf), [2n, 3n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("what a wait says of a nonce, and what is kept there", () => {
  it.effect("the payment is mined, not its cancellation: that one is never sent again", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      yield* send(instead(0), 0n);
      yield* told(hashes[0]!, "mined", 0);
      yield* node.forget(0);
      yield* send(open, 1n);
      assert.deepStrictEqual(node.sends.map(valueOf), [1000n, 0n, 1n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("replaced here, and a wait on the first: the replacement comes back", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      const other = yield* send(instead(0), 2000n);
      yield* told(hashes[0]!, "outrun", 0, other.hashes[0]);
      yield* node.forget(0);
      yield* send(open, 1n);
      assert.deepStrictEqual(node.paid(), [2000n, 1n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  // whoever waits is told that the payment is over, and signs it again: what was to be mined in its
  // place would pay a second time
  for (const [how, by] of [
    ["the payment reverted", undefined],
    ["another program took the nonce", `0x${"02".repeat(32)}`],
  ] as const) {
    it.effect(`more fees for a payment, and ${how}: neither is sent again`, () => {
      const node = pool();
      return Effect.gen(function* () {
        const { hashes } = yield* send(set, 1000n);
        yield* send(instead(0), 1000n);
        yield* told(hashes[0]!, "outrun", 0, by);
        const again = yield* send(set, 1000n);
        assert.deepStrictEqual(again.nonces, [1]);
        yield* node.forget(0, 1);
        yield* Effect.exit(send(open, 1n));
        yield* waits;
        assert.strictEqual(node.sends.filter((raw) => nonceOf(raw) === 0).length, 2);
      }).pipe(node.provide, Effect.provide(Alice));
    });
  }

  it.effect("mined for a first wait, lost for a second: its nonce is free again", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      yield* told(hashes[0]!, "mined", 0);
      yield* node.forget(0);
      yield* told(hashes[0]!, "lost", 0);
      assert.deepStrictEqual((yield* send(set, 1000n)).nonces, [0]);
      assert.deepStrictEqual((yield* send(open, 1n)).nonces, [1]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a nonce given back, and one above it is mined: nothing is sent at it", () => {
    const node = pool();
    return Effect.gen(function* () {
      node.state.answersIn = 100;
      node.state.refuses = (raw) => (valueOf(raw) === 7n ? "transaction underpriced" : undefined);
      const first = yield* Effect.forkChild(Effect.exit(send(set, 7n)));
      yield* TestClock.adjust(1);
      const second = yield* Effect.forkChild(send(set, 1n));
      yield* TestClock.adjust(100);
      yield* Fiber.join(first);
      const { hashes, nonces } = yield* Fiber.join(second);
      assert.deepStrictEqual(nonces, [1]);
      const counter = yield* Counter.of(alice.address, ANVIL);
      assert.deepStrictEqual(counter.holes, [0]);
      // another program filled it
      yield* told(hashes[0]!, "mined", 1);
      const third = yield* Effect.forkChild(send(set, 2n));
      yield* TestClock.adjust(100);
      assert.deepStrictEqual((yield* Fiber.join(third)).nonces, [2]);
    }).pipe(
      node.provide,
      Effect.provide(
        Signer.privateKey(keyOf(alice), {
          nonces: Signer.Nonces.pipelined({ inFlight: 4, gap: "leave" }),
        }),
      ),
    );
  });

  it.effect(
    "what is mined at a nonce fills those below it, and nothing is given back there",
    () => {
      const node = pool();
      const Fast = Signer.privateKey(keyOf(alice), {
        nonces: Signer.Nonces.pipelined({ inFlight: 4, gap: "leave" }),
      });
      return Effect.gen(function* () {
        node.state.answersIn = 100;
        node.state.refuses = (raw) => (valueOf(raw) === 7n ? "transaction underpriced" : undefined);
        // the first is refused: its nonce is given back. The third is refused later than a wait ends
        const first = yield* Effect.forkChild(Effect.exit(send(set, 7n)));
        yield* TestClock.adjust(1);
        const second = yield* Effect.forkChild(send(set, 1n));
        yield* TestClock.adjust(99);
        yield* Fiber.join(first);
        const third = yield* Effect.forkChild(Effect.exit(send(set, 7n)));
        yield* TestClock.adjust(1);
        const { hashes } = yield* Fiber.join(second);
        // another program filled them, and all are mined
        yield* told(hashes[0]!, "mined", 1);
        yield* TestClock.adjust(100);
        yield* Fiber.join(third);
        const counter = yield* Counter.of(alice.address, ANVIL);
        assert.deepStrictEqual(counter.holes, []);
        assert.deepStrictEqual(
          (yield* Effect.forkChild(send(set, 2n)).pipe(
            Effect.tap(() => TestClock.adjust(100)),
            Effect.flatMap(Fiber.join),
          )).nonces,
          [2],
        );
      }).pipe(node.provide, Effect.provide(Fast));
    },
  );
});

describe("a payment that is lost, sent again at its nonce", () => {
  const strategies: Record<string, Signer.Nonces> = {
    serial: Signer.Nonces.serial,
    pipelined: Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }),
    "a strategy of the program": (() => {
      let next = 0;
      return { use: (_account, _chainId, _count, send) => Effect.suspend(() => send(next++)) };
    })(),
  };
  /** What the node says of the one that is sent again, when the lost one is there after all. */
  const answers = {
    "is in the pool again": "replacement transaction underpriced",
    "was mined after all": "nonce too low",
    "never comes back": undefined,
  };
  for (const [name, nonces] of Object.entries(strategies)) {
    it.effect(`${name}: paid once, wherever the lost one is`, () =>
      Effect.gen(function* () {
        for (const [where, words] of Object.entries(answers)) {
          const node = pool();
          const mine = Signer.privateKey(keyOf(alice), { nonces });
          yield* Effect.gen(function* () {
            const first = yield* send(set, 1000n);
            const [nonce] = first.nonces!;
            const [raw] = node.sends;
            yield* node.forget(nonce!);
            const at = yield* told(first.hashes[0]!, "lost");
            assert.strictEqual(at, nonce, where);
            if (words !== undefined) node.has.set(nonce!, raw!);
            if (where === "was mined after all") node.use(nonce!, first.hashes[0]);
            node.state.refuses = (raw) => (nonceOf(raw) === nonce ? words : undefined);
            const again = yield* outcome(send({ ...open, nonce: nonce! }, 1000n));
            // mined, it is these very bytes: the send gives the payment that is there
            const isThere = where !== "is in the pool again";
            assert.strictEqual(Exit.isSuccess(again), isThere, where);
            // no other nonce was tried, and one payment is there
            assert.deepStrictEqual(node.sends.map(nonceOf), [nonce, nonce], where);
            assert.deepStrictEqual([...node.has.values()].map(valueOf), [1000n], where);
          }).pipe(node.provide, Effect.provide(mine));
        }
      }),
    );
  }
});

describe("a counter", () => {
  it.effect("knows nothing more of what it sent once it is reset", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send();
      yield* send(open);
      const counter = yield* Counter.of(alice.address, ANVIL);
      const first = { hash: hashes[0]!, nonce: 0 };
      assert.strictEqual(Counter.word(counter, first, 0), "here");
      yield* Signer.Nonces.reset(alice.address);
      assert.isUndefined(Counter.word(counter, first, 0));
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a send at a set nonce that got no answer: the count is read before the next", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      node.state.refuses = () =>
        RpcError.fromWire({ code: -32603, message: "execution aborted (timeout = 5s)" });
      node.state.answersIn = 300_000;
      const cut = yield* Effect.forkChild(send({ ...set, nonce: 1 }));
      yield* TestClock.adjust(1);
      yield* Fiber.interrupt(cut);
      node.state.answersIn = 0;
      node.state.refuses = () => undefined;
      // it had arrived
      node.has.set(1, "0x02");
      assert.deepStrictEqual((yield* send()).nonces, [2]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("the same for one whose nonce was handed out", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      node.state.answersIn = 300_000;
      const cut = yield* Effect.forkChild(send());
      yield* TestClock.adjust(1);
      yield* Fiber.interrupt(cut);
      node.state.answersIn = 0;
      assert.deepStrictEqual((yield* send(set, 5n)).nonces, [2]);
      assert.strictEqual(node.count("eth_getTransactionCount"), 2);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("and for what a program sends itself with `use`, which got no answer", () => {
    const node = pool();
    const silence = new TransportError.TransportError({
      reason: { _tag: "ConnectionLost" },
      message: "Lost",
    });
    return Effect.gen(function* () {
      yield* send();
      const sending = (nonce: number) => {
        // it arrives, and the answer does not
        node.has.set(nonce, "0x02");
        return Effect.fail(silence);
      };
      yield* Effect.exit(Signer.Nonces.serial.use(alice.address, ANVIL, 1, sending));
      assert.deepStrictEqual((yield* send()).nonces, [2]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect('is past a nonce that is "too low", on a node that still counts it', () => {
    const node = pool();
    node.state.count = 0;
    node.use(0);
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* send()).nonces, [1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a doubt raised while the node counts is not answered by that count", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      const counter = yield* Counter.of(alice.address, ANVIL);
      node.state.countsIn = 100;
      const reading = yield* Effect.forkChild(Counter.read(counter));
      yield* TestClock.adjust(1);
      Counter.doubt(counter);
      yield* TestClock.adjust(100);
      yield* Fiber.join(reading);
      assert.isTrue(Counter.inDoubt(counter));
      const settling = yield* Effect.forkChild(Counter.settle(counter));
      yield* TestClock.adjust(100);
      yield* Fiber.join(settling);
      assert.isFalse(Counter.inDoubt(counter));
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect(
    "knows nothing before the first send: a signature has the nonce the node counts",
    () => {
      const node = pool();
      node.state.count = 4;
      return Effect.gen(function* () {
        const signed = yield* Signer.Sender.use((signer) =>
          signer.signTransaction(alice.address, pay(bob.address), set),
        );
        assert.strictEqual(signed.nonce, 4);
      }).pipe(node.provide, Effect.provide(Alice));
    },
  );

  it.effect("a nonce given back is what the next signature has, and is filled once", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send({ ...set, nonce: 1 });
      const counter = yield* Counter.of(alice.address, ANVIL);
      yield* Counter.settle(counter);
      Counter.release(counter, 0);
      const signs = Signer.Sender.use((signer) =>
        signer.signTransaction(alice.address, pay(bob.address), set),
      );
      assert.strictEqual((yield* signs).nonce, 0);
      Counter.doubt(counter);
      assert.strictEqual((yield* signs).nonce, 0);
      // sent by hand at it
      yield* send({ ...set, nonce: 0 });
      assert.strictEqual((yield* signs).nonce, 2);
      assert.deepStrictEqual((yield* send(set)).nonces, [2]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a nonce given back twice, with a count in between, is handed out once", () => {
    const node = pool();
    return Effect.gen(function* () {
      const counter = yield* Counter.of(alice.address, ANVIL);
      yield* Counter.settle(counter);
      const nonce = Counter.take(counter);
      Counter.release(counter, nonce);
      yield* Counter.read(counter);
      Counter.release(counter, nonce);
      assert.deepStrictEqual([Counter.take(counter), Counter.take(counter)], [0, 1]);
    }).pipe(node.provide);
  });
});

describe("a look at many nonces", () => {
  it.effect("goes through what waits once, and not again for each nonce", () => {
    const node = pool();
    return Effect.gen(function* () {
      const counter = yield* Counter.of(alice.address, ANVIL);
      const keep = (nonce: number, count: number) =>
        Counter.at(
          counter,
          nonce,
          () => Effect.succeed({ hash: keccak256(`0x${nonce}`), raw: "0x", at: 0 } as const),
          count,
        );
      // one that delegates takes two nonces: from then on, a nonce may be that of an authorization
      yield* keep(10, 2);
      for (let nonce = 12; nonce < 62; nonce++) yield* keep(nonce, 1);
      let walks = 0;
      const entries = counter.sent[Symbol.iterator].bind(counter.sent);
      counter.sent[Symbol.iterator] = () => {
        walks++;
        return entries();
      };
      node.state.count = 10;
      yield* Look.look(counter);
      assert.isBelow(walks, 5);
    }).pipe(node.provide);
  });

  it.effect("ends when a payment was sent at a nonce that is far off", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      // a time in milliseconds
      yield* send({ ...set, nonce: 1_798_000_000_000 });
      const { reason } = yield* missing(send(open));
      assert.deepStrictEqual(reason, { _tag: "MissingNonce", nonce: 1 });
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("does not end at what the program gave to a relay, however much that is", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      const given = Signer.Nonces.serial.use(alice.address, ANVIL, 1, () =>
        Effect.succeed("given"),
      );
      yield* Effect.repeat(given, { times: 299 });
      const above = yield* send(set, 5n);
      assert.deepStrictEqual(above.nonces, [301]);
      yield* node.forget(301);
      yield* send(open, 6n);
      assert.strictEqual(valueOf(node.has.get(301)!), 5n);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect(
    "does not end below what is known to be mined: the nonce missing above is found",
    () => {
      const node = pool();
      return Effect.gen(function* () {
        const counter = yield* Counter.of(alice.address, ANVIL);
        yield* send();
        // a wait saw one mined at 300, and the node is behind it
        Counter.mined(counter, 300);
        yield* send({ ...set, nonce: 305 });
        node.state.count = 0;
        const { reason } = yield* missing(send(open));
        assert.deepStrictEqual(reason, { _tag: "MissingNonce", nonce: 301 });
      }).pipe(node.provide, Effect.provide(Alice));
    },
  );
});

describe("a look that gets no answer", () => {
  it.effect("is over after ten seconds: the send leaves, and the next one looks anew", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      node.state.countsIn = 24 * 3_600_000;
      const waiting = yield* Effect.forkChild(send(open));
      yield* TestClock.adjust("9999 millis");
      assert.isUndefined(waiting.pollUnsafe());
      node.state.countsIn = 0;
      yield* TestClock.adjust(1);
      assert.deepStrictEqual((yield* Fiber.join(waiting)).nonces, [1]);
      assert.deepStrictEqual((yield* send(open)).nonces, [2]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a wait that is about to say that a payment is lost lets it end", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      yield* node.forget(0);
      node.state.answersIn = 100;
      yield* Lookout.look(alice.address);
      const quiet = yield* Effect.forkChild(Lookout.quiet(undefined));
      yield* TestClock.adjust(99);
      assert.isUndefined(quiet.pollUnsafe());
      yield* TestClock.adjust(1);
      yield* Fiber.join(quiet);
      assert.isTrue(node.has.has(0));
      // none runs
      yield* Lookout.quiet(alice.address);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("one the node lost, and refuses now", () => {
  it.effect("the next send fails with that refusal, and leaves the payment alone", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      yield* node.forget(0);
      node.state.refuses = () => "insufficient funds for gas * price + value";
      for (const fields of [open, set]) {
        if (fields === set) yield* TestClock.adjust("10 seconds");
        const error = yield* refused(fields);
        assert(error._tag === "SignerError");
        assert.strictEqual(error.reason._tag, "InsufficientFunds");
        if (fields === set) continue;
        assert.strictEqual(
          error.message,
          `The account cannot pay for the transaction: The node lost ${hashes[0]} (nonce 0), and refuses it now. What you send would wait behind it. insufficient funds for gas * price + value. Send something else with fields: { nonce: 0 } to give it up`,
        );
        // the bytes that were signed and the key are in nothing it says
        assert.notInclude(written(error), node.sends[0]!.slice(2));
        assert.notInclude(written(error), alice.hex.slice(2));
      }
      // only the bytes of the payment went out: nothing was sent behind it, or in its place
      assert.deepStrictEqual(new Set(node.sends), new Set([node.sends[0]]));

      // the account was given what it lacked: the payment goes, then the next one
      node.state.refuses = () => undefined;
      yield* send(open, 1n);
      assert.deepStrictEqual(node.paid(), [1000n, 1n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("in words that nobody knows: once it says so for 3 seconds, and not before", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      yield* node.forget(0);
      let times = 2;
      node.state.refuses = () => (times-- > 0 ? "a sentence nobody knows" : undefined);
      const passing = yield* Effect.forkChild(send(open, 1n));
      yield* TestClock.adjust("600 millis");
      yield* Fiber.join(passing);
      assert.deepStrictEqual(node.paid(), [1000n, 1n]);

      yield* node.forget(0, 1);
      node.state.refuses = () => "a sentence nobody knows";
      const lasting = yield* Effect.forkChild(refused(open));
      yield* TestClock.adjust("2999 millis");
      assert.isUndefined(lasting.pollUnsafe());
      yield* TestClock.adjust("1 millis");
      assert.include((yield* Fiber.join(lasting)).message, "(nonce 0), and refuses it now");
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("and replaced while it is sent again: its bytes are not sent any more", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(instead(0), 1000n);
      const [first] = node.sends;
      yield* node.forget(0);
      // the next send has it sent again, for three seconds
      node.state.refuses = () => "a sentence nobody knows";
      const next = yield* Effect.forkChild(send(open, 1n));
      yield* TestClock.adjust("300 millis");
      assert.deepStrictEqual(node.sends, [first, first, first]);
      node.state.refuses = () => undefined;
      // the program gives it up, for a payment with a lower fee: the node would take the first one back
      yield* send({ ...set, nonce: 0 }, 2n);
      yield* TestClock.adjust("3 seconds");
      yield* Fiber.join(next);
      assert.deepStrictEqual(node.paid(), [2n, 1n]);
      assert.notInclude(node.sends.slice(3), first);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a replacement that a server let nobody in with: the first one is sent again", () => {
    const node = pool();
    const closed = new TransportError.TransportError({
      reason: { _tag: "HttpStatus", status: 401, body: "" },
      message: "HTTP 401",
    });
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      node.state.refuses = () => closed;
      assert.strictEqual(yield* Effect.flip(send(instead(0), 1n)), closed);
      node.state.refuses = () => undefined;
      yield* node.forget(0);
      yield* send(open, 2n);
      assert.deepStrictEqual(node.paid(), [1000n, 2n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("something else can be sent at its nonce, with the next call", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      yield* node.forget(0);
      node.state.refuses = (raw) =>
        valueOf(raw) === 1000n ? "transaction pool is full" : undefined;
      yield* refused();
      yield* sent(alice.address, [pay(bob.address, 7n), pay(bob.address, 8n)], {
        fields: [{ ...set, nonce: 0 }, set],
      });
      assert.deepStrictEqual(node.paid(), [7n, 8n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("a nonce nothing of ours is at", () => {
  it.effect("with nothing of ours above it: the next send takes it", () => {
    const node = pool();
    return Effect.gen(function* () {
      // another program sent at 0, and ours was refused at 1
      node.has.set(0, "0x02");
      node.state.refuses = () => "insufficient funds";
      yield* refused();
      node.state.refuses = () => undefined;
      yield* node.forget(0);
      assert.deepStrictEqual((yield* send(open)).nonces, [0]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("below one that was set: a warning, then a failure until it is sent", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send({ ...set, nonce: 2 });
      yield* TestClock.adjust("2999 millis");
      assert.deepStrictEqual(node.logs, []);
      yield* TestClock.adjust(1);
      assert.strictEqual(node.logs.length, 1);
      assert.include(node.logs[0], "level=WARN");
      const message = `Nothing is at nonce 0 of ${alice.address} on chain 31337, and this signer has nothing to send there again. What it sent above it waits: send something at it, with fields: { nonce: 0 }`;
      assert.include(node.logs[0], message);

      // with every field set too: it is known, so it is looked at before the send
      for (const fields of [open, set]) {
        const error = yield* missing(send(fields));
        assert.deepStrictEqual(error.reason, { _tag: "MissingNonce", nonce: 0 });
        assert.strictEqual(error.message, message);
      }
      assert.deepStrictEqual(node.sends.map(nonceOf), [2]);

      yield* send({ ...set, nonce: 0 });
      yield* send({ ...set, nonce: 1 });
      yield* TestClock.adjust("3 seconds");
      assert.deepStrictEqual((yield* send(open)).nonces, [3]);
      assert.strictEqual(node.logs.length, 1);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("that shows up late, on a node behind the others, is no failure", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      // another program sends at 1, and the node that counts has not heard of it yet
      node.has.set(1, "0x02");
      yield* send(open);
      yield* node.forget(1);
      const fiber = yield* Effect.forkChild(send(open));
      yield* TestClock.adjust("1 second");
      assert.strictEqual(node.sends.length, 2);
      node.has.set(1, "0x02");
      yield* TestClock.adjust("500 millis");
      assert.deepStrictEqual((yield* Fiber.join(fiber)).nonces, [3]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("that a send has, and signs for an hour, is no failure of the others", () => {
    const node = pool();
    const nonces = Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" });
    return Effect.gen(function* () {
      yield* Effect.forkChild(nonces.use(alice.address, ANVIL, 1, () => Effect.sleep("1 hour")));
      yield* TestClock.adjust(1);
      const next = yield* outcome(send(open));
      assert.deepStrictEqual(Exit.isSuccess(next) && next.value.nonces, [1]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Signer.privateKey(keyOf(alice), { nonces })));
  });

  it.effect("is filled in the same submission as calls that set no nonce", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send({ ...set, nonce: 1 });
      const both = sent(alice.address, [pay(bob.address), pay(bob.address)], {
        fields: [{ ...set, nonce: 0 }, set],
      });
      assert.deepStrictEqual((yield* both).nonces, [0, 2]);
      yield* TestClock.adjust("1 hour");
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("two of them: filling the first in a submission does not hide the second", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send({ ...set, nonce: 2 });
      const both = sent(alice.address, [pay(bob.address), pay(bob.address)], {
        fields: [{ ...set, nonce: 0 }, set],
      });
      assert.deepStrictEqual((yield* missing(both)).reason, { _tag: "MissingNonce", nonce: 1 });
      assert.deepStrictEqual(node.sends.map(nonceOf), [2]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("known to be used: the node is behind, the send goes on, and a warning says it", () => {
    const node = pool();
    return Effect.gen(function* () {
      for (let nonce = 0; nonce < 3; nonce++) {
        const { hashes } = yield* send();
        yield* told(hashes[0]!, "outrun", nonce);
      }
      node.state.count = 1;
      assert.deepStrictEqual((yield* send(open)).nonces, [3]);
      assert.deepStrictEqual(node.logs, []);
      yield* TestClock.adjust("3 seconds");
      assert.strictEqual(node.logs.length, 1);
      assert.include(
        node.logs[0],
        `The node expects nonce 1 of ${alice.address} on chain 31337, and every nonce below 3 was used.`,
      );
      assert.include(node.logs[0], "If it lasts, send something at it, with fields: { nonce: 1 }.");
      assert.include(node.logs[0], "Signer.Nonces.reset(");
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("known to be used, on a node that is behind for a second: nothing is said", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send();
      yield* told(hashes[0]!, "outrun", 0);
      node.state.count = 0;
      yield* send(open);
      yield* TestClock.adjust("1 second");
      node.state.count = undefined;
      yield* TestClock.adjust("1 hour");
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("under a strategy of the program: a warning, and never a failure", () => {
    const node = pool();
    let next = 0;
    const shared: Signer.Nonces = {
      use: (_account, _chainId, _count, send) => Effect.suspend(() => send(next++)),
    };
    return Effect.gen(function* () {
      yield* send(open);
      // another process took nonce 1, and never sent it
      next++;
      yield* send(open);
      assert.deepStrictEqual((yield* send(open)).nonces, [3]);
      yield* TestClock.adjust("3 seconds");
      assert.strictEqual(node.logs.length, 1);
      assert.include(node.logs[0], "Nothing is at nonce 1");

      // what it sent is kept all the same, and a refusal of it now is one
      yield* node.forget(0);
      node.state.refuses = (raw) => (nonceOf(raw) === 0 ? "transaction pool is full" : undefined);
      assert.include((yield* refused()).message, "(nonce 0), and refuses it now");
    }).pipe(node.provide, Effect.provide(Signer.privateKey(keyOf(alice), { nonces: shared })));
  });
});

describe("what a program sent itself, at a nonce it had from `use`", () => {
  const { serial } = Signer.Nonces;

  it.effect("is not missing", () => {
    const node = pool();
    return Effect.gen(function* () {
      const nonce = yield* serial.use(alice.address, ANVIL, 1, Effect.succeed);
      assert.strictEqual(nonce, 0);
      assert.deepStrictEqual((yield* send(open)).nonces, [1]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  for (const [what, refusal, within] of [
    ["was refused", "insufficient funds", "3 seconds"],
    ["was cut, and never arrived", undefined, "1 second"],
  ] as const) {
    it.effect(`keeps that nonce, also when one of this signer ${what} there before`, () => {
      const node = pool();
      node.state.refuses = () => refusal;
      node.state.answersIn = 2_000;
      return Effect.gen(function* () {
        const using = serial.use(alice.address, ANVIL, 1, (nonce) =>
          // then the program hands its own bytes to a relay, which shows them to nobody
          Effect.exit(Effect.timeoutOption(send({ ...set, nonce }), within)),
        );
        const fiber = yield* Effect.forkChild(using);
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(fiber);
        node.has.clear();
        node.state.refuses = () => undefined;
        node.state.answersIn = 0;
        assert.deepStrictEqual((yield* send(open)).nonces, [1]);
      }).pipe(node.provide, Effect.provide(Alice));
    });
  }

  it.effect("keeps that nonce, also when one of this signer was accepted there and lost", () => {
    const node = pool();
    return Effect.gen(function* () {
      const sending = Effect.fnUntraced(function* (nonce: number) {
        const { hashes } = yield* send({ ...set, nonce }, 1n);
        yield* told(hashes[0]!, "lost", nonce);
        node.has.set(nonce, "0x02");
      });
      yield* serial.use(alice.address, ANVIL, 1, sending);
      assert.deepStrictEqual((yield* send(set, 2n)).nonces, [1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  for (const [what, within] of [
    ["was accepted", "3 seconds"],
    ["was cut", "1 second"],
  ] as const) {
    it.effect(
      `is not sent again at the next one, when one of this signer ${what} there and is mined`,
      () => {
        const node = pool();
        node.state.answersIn = 2_000;
        const nonces: Array<number> = [];
        return Effect.gen(function* () {
          const using = serial.use(alice.address, ANVIL, 1, (nonce) => {
            nonces.push(nonce);
            return Effect.andThen(
              Effect.timeoutOption(send({ ...set, nonce }), within),
              // a block came: what the node says of the program's own bytes
              Effect.fail(RpcError.fromWire({ code: -32000, message: "nonce too low" })),
            );
          });
          const fiber = yield* Effect.forkChild(Effect.flip(using));
          yield* TestClock.adjust("10 seconds");
          assert.strictEqual((yield* Fiber.join(fiber)).message, "nonce too low");
          assert.deepStrictEqual(nonces, [0]);
        }).pipe(node.provide, Effect.provide(Alice));
      },
    );
  }

  it.effect("is sent again at the next one, when another program used the first", () => {
    const node = pool();
    const nonces: Array<number> = [];
    return Effect.gen(function* () {
      const nonce = yield* serial.use(alice.address, ANVIL, 1, (nonce) => {
        nonces.push(nonce);
        node.state.count = 1;
        return nonce === 0
          ? Effect.fail(RpcError.fromWire({ code: -32000, message: "nonce too low" }))
          : Effect.succeed(nonce);
      });
      assert.strictEqual(nonce, 1);
      assert.deepStrictEqual(nonces, [0, 1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is a warning once the node lacks it for a minute, below a payment", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      yield* serial.use(alice.address, ANVIL, 1, Effect.succeed);
      yield* looks(12);
      assert.deepStrictEqual(node.logs, []);
      assert.deepStrictEqual((yield* send(open)).nonces, [2]);
      yield* looks(6);
      assert.deepStrictEqual(node.logs, []);
      yield* looks(1);
      assert.strictEqual(node.warnings().length, 1);
      assert.include(node.logs[0], `nothing at nonce 1 of ${alice.address} on chain 31337`);
      assert.include(node.logs[0], "send something at it, with fields: { nonce: 1 }");
      // it may be with a relay: what comes next leaves at once, and again when the node forgets it
      assert.deepStrictEqual((yield* send(open)).nonces, [3]);
      assert.deepStrictEqual(yield* node.asks(send(set, 3n)), ["eth_sendRawTransaction"]);
      yield* node.forget(4);
      yield* looks(1);
      assert.strictEqual(valueOf(node.has.get(4)!), 3n);
      yield* looks(3);
      assert.strictEqual(node.warnings().length, 1);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is looked for once beside a send, not again and again", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* serial.use(alice.address, ANVIL, 1, Effect.succeed);
      yield* send();
      yield* TestClock.adjust("10 seconds");
      const asked = yield* node.asks(Effect.andThen(send(), TestClock.adjust("5 seconds")));
      assert.lengthOf(
        asked.filter((method) => method === "eth_getTransactionCount"),
        1,
      );
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("Signer.Nonces", () => {
  it.effect("a nonce given back is filled with the gas the node measures, as on Arbitrum", () => {
    const node = pool();
    const Fast = Signer.privateKey(keyOf(alice), {
      nonces: Signer.Nonces.pipelined({ inFlight: 2, gap: "fill" }),
    });
    return Effect.gen(function* () {
      node.state.gas = "0x5382"; // 21,378 for a transfer to oneself
      node.state.price = "0x3b9aca00";
      node.state.refuses = (raw) => {
        const { gas, value } = parseTransaction(raw);
        if (gas! < 21_378n) return "intrinsic gas too low";
        return value === 1n ? "transaction underpriced" : undefined;
      };
      node.state.answersIn = 100;
      const enough = { ...set, gas: 30_000n };
      const both = Effect.all([Effect.exit(send(enough, 1n)), send(enough, 2n)], {
        concurrency: "unbounded",
      });
      yield* outcome(both);
      assert.deepStrictEqual(node.paid(), [0n, 2n]);
      // what the node measures, and a fifth more
      assert.strictEqual(parseTransaction(node.has.get(0)!).gas, 25_653n);
      assert.strictEqual(node.count("eth_estimateGas"), 1);
    }).pipe(node.provide, Effect.provide(Fast));
  });

  it.effect("a nonce given back is left to a send that waits for its turn", () => {
    const node = pool();
    const Fast = Signer.privateKey(keyOf(alice), {
      nonces: Signer.Nonces.pipelined({ inFlight: 2, gap: "fill" }),
    });
    return Effect.gen(function* () {
      node.state.price = "0x3b9aca00";
      node.state.refuses = (raw) => {
        // the second is there when the first is refused, and the third is on its way
        node.state.answersIn = [0, 2_000, 1_000, 5_000][Number(valueOf(raw))] ?? 0;
        return valueOf(raw) === 1n ? "transaction underpriced" : undefined;
      };
      const all = [1n, 2n, 3n, 4n].map((value) => Effect.exit(send(set, value)));
      yield* Effect.forkChild(Effect.all(all, { concurrency: "unbounded" }));
      yield* TestClock.adjust("10 seconds");
      assert.deepStrictEqual(node.paid(), [4n, 2n, 3n]);
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(Fast));
  });

  it.effect("a nonce given back that could not be filled is the next one", () => {
    const node = pool();
    const Fast = Signer.privateKey(keyOf(alice), {
      nonces: Signer.Nonces.pipelined({ inFlight: 2, gap: "fill" }),
    });
    return Effect.gen(function* () {
      node.state.refuses = (raw) => (valueOf(raw) === 1n ? "transaction underpriced" : undefined);
      node.state.answersIn = 100;
      const both = Effect.all([Effect.exit(send(set, 1n)), send(set, 2n)], {
        concurrency: "unbounded",
      });
      yield* outcome(both);
      node.state.answersIn = 0;
      assert.deepStrictEqual(node.sends.map(nonceOf), [0, 1]);
      // the node does not say its fees, which an empty transaction needs
      assert.include(node.logs.join("\n"), "could not be filled");
      assert.deepStrictEqual((yield* send(set, 3n)).nonces, [0]);
    }).pipe(node.provide, Effect.provide(Fast));
  });
});

describe("what a wait has looked at", () => {
  it.effect("at most every ten seconds, the count once, and what was lost is sent again", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      assert.deepStrictEqual(yield* node.asks(waits), []);
      yield* node.forget(0);
      assert.deepStrictEqual(yield* node.asks(waits), [
        "eth_getTransactionCount",
        "eth_sendRawTransaction",
      ]);
      assert.deepStrictEqual(node.sends, [node.sends[0]!, node.sends[0]!]);
      assert.deepStrictEqual(yield* node.asks(waits), []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a missing nonce is a warning at the second look, then every minute", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      node.has.set(1, "0x02");
      yield* send(open);
      yield* node.forget(1);
      const asked = yield* node.asks(looks(1));
      assert.deepStrictEqual(asked, ["eth_getTransactionCount"]);
      assert.strictEqual(node.warnings().length, 0);
      yield* looks(1);
      assert.strictEqual(node.warnings().length, 1);
      assert.include(node.logs[0], "Nothing is at nonce 1");
      yield* looks(5);
      assert.strictEqual(node.warnings().length, 1);
      yield* looks(1);
      assert.strictEqual(node.warnings().length, 2);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("of the account it waits for, whichever sent last", () => {
    const node = pool();
    const Carol = Signer.privateKey(keyOf(carol));
    return Effect.gen(function* () {
      yield* send();
      const [first] = node.sends;
      yield* sent(carol.address, [pay(bob.address)], { fields: set }).pipe(Effect.provide(Carol));
      node.has.clear();
      yield* TestClock.adjust("10 seconds");
      yield* waits;
      assert.strictEqual(node.sends[2], first);
      assert.strictEqual(node.sends.length, 3);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("Signer.Nonces.reset", () => {
  it.effect("the next nonce is the node's count, and nothing sent before goes again", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      yield* told(hashes[0]!, "mined", 0);
      yield* send(set, 1000n);
      yield* send({ ...set, nonce: 5 }, 1000n);
      yield* TestClock.adjust("3 seconds");
      assert.strictEqual(node.logs.length, 1);
      // the chain was taken back to its start
      node.has.clear();
      yield* Signer.Nonces.reset(alice.address);
      assert.deepStrictEqual((yield* send(set, 1n)).nonces, [0]);
      yield* send(open, 2n);
      yield* TestClock.adjust("1 hour");
      assert.deepStrictEqual(node.paid(), [1n, 2n]);
      assert.deepStrictEqual([node.has.size, node.logs.length], [2, 1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("what the node had mined before is not known to be, though it answers late", () => {
    const node = pool();
    return Effect.gen(function* () {
      for (let nonce = 0; nonce < 70; nonce++) yield* send();
      Object.assign(node.state, { count: 70, mined: 70, countsIn: 100 });
      const counter = yield* Counter.of(alice.address, ANVIL);
      const reading = yield* Effect.forkChild(Counter.read(counter));
      yield* TestClock.adjust(1);
      node.has.clear();
      yield* Signer.Nonces.reset(alice.address);
      yield* TestClock.adjust(100);
      yield* Fiber.join(reading);
      // nor is it an answer to a wait
      assert.deepStrictEqual([counter.floor, counter.counted.next], [0, 0]);
      Object.assign(node.state, { count: undefined, countsIn: 0 });
      assert.deepStrictEqual((yield* send()).nonces, [0]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("nor when a send that asks whether the account delegates hears of it late", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* Tx.submit(pay(bob.address), { fields: set }).pipe(Tx.delegate(simple7702.address));
      Object.assign(node.state, { mined: 2, countsIn: 100 });
      const counter = yield* Counter.of(alice.address, ANVIL);
      const asking = yield* Effect.forkChild(Counter.delegates(counter));
      yield* TestClock.adjust(1);
      yield* Signer.Nonces.reset(alice.address);
      yield* TestClock.adjust(100);
      yield* Fiber.join(asking);
      assert.strictEqual(counter.floor, 0);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("clears a look that hangs", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(open);
      node.state.countsIn = 24 * 3_600_000;
      const stuck = yield* Effect.forkChild(send(open));
      yield* TestClock.adjust(1);
      node.state.countsIn = 0;
      yield* Fiber.interrupt(stuck);
      yield* Signer.Nonces.reset(alice.address);
      assert.deepStrictEqual((yield* send(open)).nonces, [1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("does not give out a nonce that is on its way", () => {
    const node = pool();
    const Fast = Signer.privateKey(keyOf(alice), {
      nonces: Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }),
    });
    return Effect.gen(function* () {
      node.state.count = 0;
      node.state.answersIn = 1000;
      const first = yield* Effect.forkChild(send(set, 1n));
      yield* TestClock.adjust(1);
      yield* Signer.Nonces.reset(alice.address);
      const second = yield* Effect.forkChild(send(set, 2n));
      yield* TestClock.adjust("2 seconds");
      assert.deepStrictEqual((yield* Fiber.join(first)).nonces, [0]);
      assert.deepStrictEqual((yield* Fiber.join(second)).nonces, [1]);
    }).pipe(node.provide, Effect.provide(Fast));
  });
});

describe("a broadcast of the program", () => {
  it.effect("of every send: a wait lost one, and its nonce is the next one", () => {
    const node = pool();
    const relay = Tx.Broadcast.of({ send: (raw) => Effect.sync(() => keccak256(raw)) });
    return Effect.gen(function* () {
      const { hashes } = yield* send(open, 1000n);
      assert.strictEqual(yield* told(hashes[0]!, "lost"), 0);
      assert.deepStrictEqual((yield* send(open, 1000n)).nonces, [0]);
      // a wait does not ask the node about what it was never given
      yield* TestClock.adjust("10 seconds");
      assert.deepStrictEqual(yield* node.asks(waits), []);
    }).pipe(Effect.provideService(Tx.Broadcast, relay), node.provide, Effect.provide(Alice));
  });

  it.effect("the node is asked for its count beside the gas, and never sees the bytes", () => {
    const node = pool();
    const relayed: Array<Hex.Hex> = [];
    const relay = Tx.Broadcast.of({
      send: (raw) => Effect.sync(() => (relayed.push(raw), keccak256(raw))),
    });
    return Effect.gen(function* () {
      yield* send(open);
      const second = yield* node.asks(send(open));
      assert.deepStrictEqual(second.toSorted(), ["eth_estimateGas", "eth_getTransactionCount"]);
      yield* TestClock.adjust("1 minute");
      const third = yield* send(open);
      const toTheNode = Effect.provideService(Tx.Broadcast, Tx.Broadcast.defaultValue());
      // the same account without the relay: what it was given is not the node's to know
      yield* send(open).pipe(toTheNode);
      assert.deepStrictEqual(relayed.map(nonceOf), [0, 1, 2]);
      assert.deepStrictEqual(node.sends.map(nonceOf), [3]);
      yield* TestClock.adjust("1 hour");
      assert.deepStrictEqual(node.logs, []);

      // the relay gave up on the third: once a wait says so, its nonce is the next one
      yield* told(third.hashes[0]!, "lost");
      assert.deepStrictEqual((yield* send(open).pipe(toTheNode)).nonces, [2]);
    }).pipe(Effect.provideService(Tx.Broadcast, relay), node.provide, Effect.provide(Alice));
  });

  it.effect("what it took is not missing, below what the node was given", () => {
    const node = pool();
    const relay = Tx.Broadcast.of({ send: (raw) => Effect.sync(() => keccak256(raw)) });
    return Effect.gen(function* () {
      yield* Effect.provideService(send(), Tx.Broadcast, relay);
      yield* send();
      yield* looks(9);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a send with every field set asks the node nothing, nor does one at its nonce", () => {
    const node = pool();
    const relay = Tx.Broadcast.of({ send: (raw) => Effect.sync(() => keccak256(raw)) });
    return Effect.gen(function* () {
      yield* send();
      assert.deepStrictEqual(yield* node.asks(send()), []);
      yield* TestClock.adjust("1 minute");
      assert.deepStrictEqual(yield* node.asks(send()), []);
      const chosen = yield* node.asks(send({ ...open, nonce: 3 }));
      assert.deepStrictEqual(chosen, ["eth_estimateGas"]);
    }).pipe(Effect.provideService(Tx.Broadcast, relay), node.provide, Effect.provide(Alice));
  });

  it.effect("what it took keeps its nonce, and what another process sent is counted", () => {
    const node = pool();
    const relayed: Array<Hex.Hex> = [];
    const relay = Tx.Broadcast.of({
      send: (raw) => Effect.sync(() => (relayed.push(raw), keccak256(raw))),
    });
    return Effect.gen(function* () {
      // the node counts none of them
      for (let sends = 0; sends < 3; sends++) yield* send(open);
      node.state.count = 1;
      yield* send(open);
      // the three it was shown since, and two of another process
      node.state.count = 6;
      yield* send(open);
      assert.deepStrictEqual(relayed.map(nonceOf), [0, 1, 2, 3, 6]);
      assert.deepStrictEqual(node.sends, []);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(Effect.provideService(Tx.Broadcast, relay), node.provide, Effect.provide(Alice));
  });

  it.effect(
    "several at once: one that is on its way is not in the count, and keeps its nonce",
    () => {
      const node = pool();
      const relayed: Array<Hex.Hex> = [];
      const relay = Tx.Broadcast.of({
        send: (raw) =>
          Effect.delay(
            Effect.sync(() => (relayed.push(raw), keccak256(raw))),
            5_000,
          ),
      });
      const Fast = Signer.privateKey(keyOf(alice), {
        nonces: Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }),
      });
      return Effect.gen(function* () {
        const first = yield* Effect.forkChild(send(open));
        yield* TestClock.adjust("1 second");
        const second = yield* Effect.forkChild(send(open));
        yield* TestClock.adjust("10 seconds");
        yield* Fiber.join(first);
        yield* Fiber.join(second);
        assert.deepStrictEqual(relayed.map(nonceOf), [0, 1]);
      }).pipe(Effect.provideService(Tx.Broadcast, relay), node.provide, Effect.provide(Fast));
    },
  );

  it.effect("what is remembered of it does not grow", () => {
    const node = pool();
    const relay = Tx.Broadcast.of({ send: (raw) => Effect.sync(() => keccak256(raw)) });
    return Effect.gen(function* () {
      const { sent } = yield* Counter.of(alice.address, ANVIL);
      for (let nonce = 0; nonce < 1000; nonce++) {
        node.state.mined = nonce;
        assert.deepStrictEqual((yield* send()).nonces, [nonce]);
        assert.isAtMost(sent.size, 192);
      }
      // the count, with what is pending and what is mined, once in a hundred sends
      assert.isAtMost(node.count("eth_getTransactionCount"), 32);
    }).pipe(Effect.provideService(Tx.Broadcast, relay), node.provide, Effect.provide(Alice));
  });
});

describe("interrupted at any step", () => {
  /** Runs an effect for so many steps, then interrupts it: every operation is one. */
  const cut = <A, E, R>(effect: Effect.Effect<A, E, R>, steps: number) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.provideService(effect, References.MaxOpsBeforeYield, 0),
      );
      for (let step = 0; step < steps; step++) yield* Effect.yieldNow;
      const isOver = fiber.pollUnsafe() !== undefined;
      yield* Fiber.interrupt(fiber);
      return isOver;
    });

  // The same three transactions at every step: each is signed once.
  const seen = new Map<Hash.Hash, Signature.Signature>();
  const Remembering = sending(
    Effect.map(signatures(keyOf(alice)), ({ address, digest }) =>
      ofDigests(address, (hash) =>
        Effect.suspend(() => {
          const known = seen.get(hash);
          return known === undefined
            ? Effect.tap(digest(hash), (signed) => Effect.sync(() => seen.set(hash, signed)))
            : Effect.succeed(known);
        }),
      ),
    ),
  );

  const ways: Record<string, (counter: Counter.Counter) => Effect.Effect<unknown, unknown, any>> = {
    "a send": () => send(set, 5n),
    "a look": Look.look,
  };
  for (const [name, interrupted] of Object.entries(ways)) {
    it.effect(`${name}: no nonce is lost, and the next send leaves`, () =>
      Effect.gen(function* () {
        for (let steps = 0, isOver = false; !isOver; steps++) {
          const node = pool();
          isOver = yield* Effect.gen(function* () {
            yield* send();
            const counter = yield* Counter.of(alice.address, ANVIL);
            const isOver = yield* cut(interrupted(counter), steps);
            const next = yield* outcome(send(open, 6n));
            assert.isTrue(Exit.isSuccess(next), `after ${steps} steps`);
            const { handed, taken } = counter;
            assert.deepStrictEqual([handed.size, taken.size], [0, 0], `after ${steps} steps`);
            // every nonce below it is used: what was sent can be mined
            assert.strictEqual(node.paid().at(-1), 6n, `after ${steps} steps`);
            assert.strictEqual(node.paid().length, node.has.size, `after ${steps} steps`);
            return isOver;
          }).pipe(node.provide);
        }
      }).pipe(Effect.provide(Remembering)),
    );
  }
});

it.effect("a signer from a key that is redacted logs neither the key nor the bytes", () => {
  const node = pool();
  return Effect.gen(function* () {
    yield* send();
    yield* node.forget(0);
    yield* send(open);
    assert.isAbove(node.logs.length, 0);
    const logged = node.logs.join("\n");
    assert.notInclude(logged, alice.hex.slice(2));
    assert.notInclude(logged, node.sends[0]!.slice(2));
  }).pipe(
    node.provide,
    Effect.provideService(References.MinimumLogLevel, "Debug"),
    Effect.provide(Signer.privateKey(Redacted.make(alice.hex))),
  );
});
