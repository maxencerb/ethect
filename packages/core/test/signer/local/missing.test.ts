import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Redacted, References } from "effect";
import { TestClock } from "effect/testing";
import { keccak256, parseTransaction } from "viem";
import { type Hash, type Hex, RpcError, Signer, Tx } from "../../../src/index.ts";
import * as Lookout from "../../../src/internal/lookout.ts";
import * as Counter from "../../../src/signer/local/counter.ts";
import * as Look from "../../../src/signer/local/look.ts";
import { written } from "../../harness/leaks.ts";
import { Alice, alice, ANVIL, bob, carol, keyOf, pay, sent, submit } from "./kit.ts";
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
const told = (hash: Hash.Hash, became: Lookout.Over["became"], nonce?: number) =>
  Lookout.tell({ hash, nonce, became }, nonce === undefined ? undefined : alice.address);

/** The look a wait has done at each head. */
const waits = Effect.andThen(Lookout.look(alice.address), TestClock.adjust(1));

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
      node.forget(0);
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
      node.forget(0, 1);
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
      node.forget(0);
      yield* TestClock.adjust("10 seconds");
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
        node.forget(1);
        node.state.refuses = (raw) => (nonceOf(raw) === 0 ? words : undefined);
        assert.deepStrictEqual((yield* send(open)).nonces, [2]);
        assert.deepStrictEqual(node.sends.map(nonceOf), [0, 1, 0, 1, 2]);
        assert.deepStrictEqual(node.warnings(), []);
      }).pipe(node.provide, Effect.provide(Alice));
    });
  }

  it.effect("is over once the node says its nonce is used: it is not sent a third time", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      node.state.count = 0;
      node.state.refuses = (raw) => (nonceOf(raw) === 0 ? "nonce too low" : undefined);
      yield* send(open);
      yield* send(open);
      assert.strictEqual(node.sends.filter((raw) => nonceOf(raw) === 0).length, 2);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a node with too many requests says nothing of it: the send fails with that", () => {
    const node = pool();
    const busy = RpcError.fromWire({ code: -32005, message: "too many requests" });
    return Effect.gen(function* () {
      yield* send();
      node.forget(0);
      node.state.refuses = () => busy;
      assert.strictEqual(yield* refused(), busy);
      node.state.refuses = () => undefined;
      assert.deepStrictEqual((yield* send(set)).nonces, [1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("the node was never given it: what is above it is looked at", () => {
    const node = pool();
    const relay = Tx.Broadcast.of({ send: (raw) => Effect.sync(() => keccak256(raw)) });
    return Effect.gen(function* () {
      yield* send().pipe(Effect.provideService(Tx.Broadcast, relay));
      yield* send();
      node.forget(1);
      assert.deepStrictEqual((yield* send(open)).nonces, [2]);
      assert.deepStrictEqual(node.sends.map(nonceOf), [1, 1, 2]);
      assert.deepStrictEqual(node.warnings(), []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("one that is on its way is not lost, however long the node takes", () => {
    const node = pool();
    const Fast = Signer.privateKey(keyOf(alice), {
      nonces: Signer.Nonces.pipelined({ inFlight: 4 }),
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
      node.forget(0);
      // with nothing to ask of the node but that
      assert.deepStrictEqual((yield* send()).nonces, [1]);
      assert.deepStrictEqual(node.sends.map(nonceOf), [0, 0, 1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("sixty-four nonces below the count are kept, and none before them", () => {
    const node = pool();
    return Effect.gen(function* () {
      for (let nonce = 0; nonce < 80; nonce++) yield* send();
      // it reads the count, 80, and what is below 16 is forgotten
      yield* send(open);
      node.forget(...Array.from({ length: 81 }, (_, nonce) => nonce).slice(16));
      const from = node.sends.length;
      yield* send(open);
      assert.deepStrictEqual(
        node.sends.slice(from).map(nonceOf),
        Array.from({ length: 66 }, (_, index) => 16 + index),
      );
      node.forget(15);
      assert.strictEqual((yield* missing(send(open))).nonce, 15);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("a payment that is over", () => {
  it.effect("what replaced it is sent again, never the payment", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      yield* send(instead(0), 0n);
      node.forget(0);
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
      node.forget(0);
      yield* send(open, 1n);
      assert.deepStrictEqual(node.paid(), [1n]);
      assert.isFalse(node.sends.slice(2).some((raw) => valueOf(raw) === 1000n));
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("one whose replacement was refused is still the one that is wanted", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      node.state.refuses = () => "transaction underpriced";
      assert.isTrue(Exit.isFailure(yield* Effect.exit(send(instead(0), 0n))));
      node.state.refuses = () => undefined;
      node.forget(0);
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
      node.forget(0, 1);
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
      node.forget(0, 1);
      yield* told(first.hashes[0]!, "lost");
      // with every field set and something of ours above it too
      const again = yield* send(set, 1000n);
      assert.deepStrictEqual(again.nonces, first.nonces);
      yield* send(open, 1n);
      assert.deepStrictEqual(node.paid(), [1000n, 5n, 1n]);
      assert.deepStrictEqual(second.nonces, [1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a wait lost what was replaced here: the replacement stays", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      yield* send(instead(0), 1000n);
      yield* told(hashes[0]!, "lost");
      node.forget(0);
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
        yield* Effect.exit(Counter.at(counter, 0, refusing));
        node.forget(0);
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
        node.forget(0);
        yield* send(open, 1n);
        assert.deepStrictEqual(node.paid(), [1000n, 1n]);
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
      // alice's nonce 0 is used, and carol has one too
      yield* told(hashes[0]!, "outrun", 0);
      node.has.clear();
      const second = sent(carol.address, [pay(bob.address, 3n)], { fields: open });
      assert.deepStrictEqual((yield* Effect.provide(second, Carol)).nonces, [1]);
      assert.deepStrictEqual(node.sends.slice(2).map(valueOf), [2n, 3n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("one the node lost, and refuses now", () => {
  it.effect("the next send fails with that refusal, and leaves the payment alone", () => {
    const node = pool();
    return Effect.gen(function* () {
      const { hashes } = yield* send(set, 1000n);
      node.forget(0);
      node.state.refuses = () => "insufficient funds for gas * price + value";
      for (const fields of [open, set]) {
        if (fields === set) yield* TestClock.adjust("10 seconds");
        const error = yield* refused(fields);
        assert(error._tag === "SignerError");
        assert.strictEqual(error.reason, "InsufficientFunds");
        if (fields === set) continue;
        assert.strictEqual(
          error.message,
          `The account cannot pay for the transaction: The node lost ${hashes[0]} (nonce 0), and refuses it now. What you send would wait behind it. insufficient funds for gas * price + value`,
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

  it.effect("something else can be sent at its nonce, with the next call", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send(set, 1000n);
      node.forget(0);
      node.state.refuses = (raw) => (valueOf(raw) === 1000n ? "txpool is full" : undefined);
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
      node.forget(0);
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
      const message = `Nothing is at nonce 0 of ${alice.address} on chain 31337, and this signer sent nothing there. What it sent above it waits. Send something at it, with fields: { nonce: 0 }`;
      assert.include(node.logs[0], message);

      // with every field set too: it is known, so it is looked at before the send
      for (const fields of [open, set]) {
        const error = yield* missing(send(fields));
        assert.deepStrictEqual([error.reason, error.nonce], ["MissingNonce", 0]);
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
      node.forget(1);
      const fiber = yield* Effect.forkChild(send(open));
      yield* TestClock.adjust("1 second");
      assert.strictEqual(node.sends.length, 2);
      node.has.set(1, "0x02");
      yield* TestClock.adjust("500 millis");
      assert.deepStrictEqual((yield* Fiber.join(fiber)).nonces, [3]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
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
      assert.strictEqual((yield* missing(both)).nonce, 1);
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
      use: (_account, _chainId, send) => Effect.suspend(() => send(next++)),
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
      node.forget(0);
      node.state.refuses = (raw) => (nonceOf(raw) === 0 ? "txpool is full" : undefined);
      assert.include((yield* refused()).message, "(nonce 0), and refuses it now");
    }).pipe(node.provide, Effect.provide(Signer.privateKey(keyOf(alice), { nonces: shared })));
  });
});

describe("Signer.Nonces", () => {
  it.effect("what a program sent itself, at a nonce it had from `use`, is not missing", () => {
    const node = pool();
    return Effect.gen(function* () {
      const nonce = yield* Signer.Nonces.serial.use(alice.address, ANVIL, Effect.succeed);
      assert.strictEqual(nonce, 0);
      assert.deepStrictEqual((yield* send(open)).nonces, [1]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("a nonce given back is filled with the gas the node measures, as on Arbitrum", () => {
    const node = pool();
    const Fast = Signer.privateKey(keyOf(alice), {
      nonces: Signer.Nonces.pipelined({ inFlight: 2 }),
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
      assert.strictEqual(parseTransaction(node.has.get(0)!).gas, 21_378n);
      assert.strictEqual(node.count("eth_estimateGas"), 1);
    }).pipe(node.provide, Effect.provide(Fast));
  });

  it.effect("a nonce given back that could not be filled is the next one", () => {
    const node = pool();
    const Fast = Signer.privateKey(keyOf(alice), {
      nonces: Signer.Nonces.pipelined({ inFlight: 2 }),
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
      node.forget(0);
      const early = yield* node.asks(waits);
      assert.deepStrictEqual(early, []);
      yield* TestClock.adjust("10 seconds");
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
    const looks = (times: number) =>
      Effect.repeat(Effect.andThen(TestClock.adjust("10 seconds"), waits), { times: times - 1 });
    return Effect.gen(function* () {
      yield* send();
      node.has.set(1, "0x02");
      yield* send(open);
      node.forget(1);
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
      nonces: Signer.Nonces.pipelined({ inFlight: 4 }),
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
  it.effect("the node is asked nothing, and never sees the bytes", () => {
    const node = pool();
    const relayed: Array<Hex.Hex> = [];
    const relay = Tx.Broadcast.of({
      send: (raw) => Effect.sync(() => (relayed.push(raw), keccak256(raw))),
    });
    return Effect.gen(function* () {
      yield* send(open);
      assert.deepStrictEqual(yield* node.asks(send(open)), ["eth_estimateGas"]);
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

  it.effect("what is remembered of it does not grow", () => {
    const node = pool();
    const relay = Tx.Broadcast.of({ send: (raw) => Effect.sync(() => keccak256(raw)) });
    return Effect.gen(function* () {
      yield* Effect.repeat(send(), { times: 199 });
      const { sent, next } = yield* Counter.of(alice.address, ANVIL);
      assert.strictEqual(next, 200);
      assert.isAtMost(sent.size, 64);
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
            assert.strictEqual(counter.taken.size, 0, `after ${steps} steps`);
            // every nonce below it is used: what was sent can be mined
            assert.strictEqual(node.paid().at(-1), 6n, `after ${steps} steps`);
            assert.strictEqual(node.paid().length, node.has.size, `after ${steps} steps`);
            return isOver;
          }).pipe(node.provide);
        }
      }).pipe(Effect.provide(Alice)),
    );
  }
});

it.effect("a signer from a key that is redacted logs neither the key nor the bytes", () => {
  const node = pool();
  return Effect.gen(function* () {
    yield* send();
    node.forget(0);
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
