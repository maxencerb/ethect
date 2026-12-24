import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Logger, Redacted } from "effect";
import { TestClock } from "effect/testing";
import { keccak256, parseTransaction } from "viem";
import { type Hex, RpcError, Signer, Transport, Tx } from "../../../src/index.ts";
import { written } from "../../harness/leaks.ts";
import { Alice, alice, bob, pay, sent, submit } from "./kit.ts";

// The nonces a node has nothing at, on a node a test writes: what is asked, and when.

const refusal = (message: string) => RpcError.fromWire({ code: -32000, message });

/** Every field set but the nonce: a send has nothing to ask of the node. */
const set = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
/** The fees set and the gas left to the node. */
const open = { maxFeePerGas: set.maxFeePerGas, maxPriorityFeePerGas: set.maxPriorityFeePerGas };

const nonceOf = (raw: Hex.Hex) => parseTransaction(raw).nonce!;

/** A node with a pool: it counts up to the first nonce it has nothing at, and can forget. */
const pool = () => {
  const has = new Map<number, Hex.Hex>();
  const asked: Array<string> = [];
  const sends: Array<Hex.Hex> = [];
  const logs: Array<string> = [];
  const state = { refuses: undefined as string | undefined, counts: true, slow: false };
  const count = () => {
    let next = 0;
    while (has.has(next)) next++;
    return next;
  };
  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.suspend((): Effect.Effect<unknown, Transport.Error> => {
        asked.push(method);
        switch (method) {
          case "eth_chainId":
            return Effect.succeed("0x7a69");
          case "eth_estimateGas":
            return Effect.succeed("0x5208");
          case "eth_getTransactionCount":
            return state.counts
              ? Effect.delay(
                  Effect.sync(() => `0x${count().toString(16)}`),
                  state.slow ? 100 : 0,
                )
              : Effect.fail(refusal("no count today"));
          case "eth_sendRawTransaction": {
            const raw = (params as ReadonlyArray<Hex.Hex>)[0]!;
            sends.push(raw);
            if (state.refuses !== undefined) return Effect.fail(refusal(state.refuses));
            if (has.get(nonceOf(raw)) === raw) return Effect.fail(refusal("already known"));
            has.set(nonceOf(raw), raw);
            return Effect.succeed(keccak256(raw));
          }
          default:
            return Effect.fail(RpcError.fromWire({ code: -32601, message: `no method ${method}` }));
        }
      }),
  });
  return {
    state,
    logs,
    sends,
    has,
    forget: (...nonces: ReadonlyArray<number>) => nonces.forEach((nonce) => has.delete(nonce)),
    /** What an effect asks, in order. */
    asks: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.suspend(() => {
        const from = asked.length;
        return Effect.map(effect, () => asked.slice(from));
      }),
    provide: <A, E, R>(effect: Effect.Effect<A, E, R | Transport.Transport>) =>
      effect.pipe(
        Effect.provideService(Transport.Transport, transport),
        Effect.provide(
          Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void logs.push(line))]),
        ),
      ),
  };
};

const send = (fields: Tx.Fields = set) => sent(alice.address, [pay(bob.address)], { fields });
const refused = (fields: Tx.Fields = open) =>
  Effect.flip(submit(alice.address, [pay(bob.address)], { fields }));

/** A send that finds a hole: it looks again for three seconds, then fails. */
const missing = (fields?: Tx.Fields) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(refused(fields));
    yield* TestClock.adjust("3 seconds");
    const error = yield* Fiber.join(fiber);
    assert.instanceOf(error, Signer.Error);
    return error as Signer.Error;
  });

describe("what a send asks about the nonces", () => {
  it.effect("nothing when every field is set, but every ten seconds, after the send", () => {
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

  it.effect("nothing with a broadcast of its own, and the node never sees the bytes", () => {
    const node = pool();
    const relayed: Array<number> = [];
    const relay = Tx.Broadcast.of({
      send: (raw) => Effect.sync(() => (relayed.push(nonceOf(raw)), keccak256(raw))),
    });
    return Effect.gen(function* () {
      yield* send(open);
      const asked = yield* node.asks(send(open));
      assert.deepStrictEqual(asked, ["eth_estimateGas"]);
      yield* TestClock.adjust("1 minute");
      yield* send(open);
      // the same account without the relay: what it was given is not the node's to know
      yield* send(open).pipe(Effect.provideService(Tx.Broadcast, Tx.Broadcast.defaultValue()));
      assert.deepStrictEqual(relayed, [0, 1, 2]);
      assert.deepStrictEqual(node.sends.map(nonceOf), [3]);
      assert.deepStrictEqual(node.logs, []);
      // the relay gave up on them: the count of the node is the next nonce again
      yield* Signer.Nonces.reset(alice.address);
      assert.deepStrictEqual((yield* send(open)).nonces, [0]);
    }).pipe(Effect.provideService(Tx.Broadcast, relay), node.provide, Effect.provide(Alice));
  });
});

describe("a transaction the node forgot", () => {
  it.effect("is sent again before the next one, the same bytes, with a warning", () => {
    const node = pool();
    return Effect.gen(function* () {
      const first = yield* sent(alice.address, [pay(bob.address), pay(bob.address)], {
        fields: set,
      });
      node.forget(0, 1);
      const next = yield* send(open);
      assert.deepStrictEqual(next.nonces, [2]);
      const [a, b] = node.sends;
      assert.deepStrictEqual(node.sends.slice(0, 4), [a!, b!, a!, b!]);
      assert.strictEqual(nonceOf(node.sends[4]!), 2);
      assert.strictEqual(node.logs.length, 2);
      assert.include(node.logs[0], "level=WARN");
      assert.include(node.logs[0], `The nonce 0 of ${alice.address}`);
      assert.include(node.logs[0], first.hashes[0]!);
      assert.include(node.logs[1], first.hashes[1]!);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is the last one accepted at its nonce, never what that one replaced", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      yield* send({ ...set, nonce: 0, maxFeePerGas: set.maxFeePerGas * 2n });
      const replacement = node.sends[1]!;
      node.forget(0);
      yield* send(open);
      assert.strictEqual(node.sends[2], replacement);
      assert.strictEqual(node.has.get(0), replacement);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is found within ten seconds by sends that ask nothing, after the send", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      const [first] = node.sends;
      node.forget(0);
      yield* TestClock.adjust("10 seconds");
      yield* send();
      yield* TestClock.adjust(1);
      // nonce 0 again, then the one after it, which the node says it has
      assert.deepStrictEqual(node.sends.map(nonceOf), [0, 1, 0, 1]);
      assert.strictEqual(node.sends[2], first);
      assert.strictEqual(node.logs.length, 1);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("that the node refuses now is a missing nonce, with the refusal as its cause", () => {
    const node = pool();
    return Effect.gen(function* () {
      const first = yield* send();
      node.forget(0);
      node.state.refuses = "insufficient funds for gas * price + value";
      const error = yield* missing();
      assert.strictEqual(error.reason, "MissingNonce");
      assert.strictEqual(error.nonce, 0);
      assert.include(error.message, first.hashes[0]!);
      assert.include(error.message, "insufficient funds");
      assert.include(error.message, "fields: { nonce: 0 }");
      assert.strictEqual((error.cause as RpcError.RpcError)._tag, "RpcError");
      // the bytes that were signed and the key are in nothing it says
      assert.notInclude(written(error), node.sends[0]!.slice(2));
      assert.notInclude(written(error), alice.hex.slice(2));
      // only the bytes of nonce 0 went out: nothing was sent behind the hole
      assert.deepStrictEqual(new Set(node.sends.map(nonceOf)), new Set([0]));

      // given up on: the next transaction takes the nonce
      node.state.refuses = undefined;
      yield* Signer.Nonces.reset(alice.address);
      assert.deepStrictEqual((yield* send(open)).nonces, [0]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("costs one look, however many send at once", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      node.forget(0);
      node.state.slow = true;
      const sending = yield* Effect.forkChild(
        node.asks(Effect.all([send(open), send(open), send(open)], { concurrency: "unbounded" })),
      );
      yield* TestClock.adjust("100 millis");
      const asked = yield* Fiber.join(sending);
      assert.strictEqual(asked.filter((method) => method === "eth_getTransactionCount").length, 1);
      assert.deepStrictEqual(node.sends.map(nonceOf), [0, 0, 1, 2, 3]);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("a nonce nothing was sent at", () => {
  it.effect("below one that was set: a warning once, then a failure until it is sent", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send({ ...set, nonce: 2 });
      assert.deepStrictEqual(node.logs, []);
      yield* TestClock.adjust("3 seconds");
      assert.strictEqual(node.logs.length, 1);
      assert.include(node.logs[0], "level=WARN");
      assert.include(node.logs[0], `The nonce 0 of ${alice.address} on chain 31337 is missing`);

      // with every field set too: the hole is known, so it is looked at before the send
      for (const fields of [open, set]) {
        const error = yield* missing(fields);
        assert.deepStrictEqual([error.reason, error.nonce], ["MissingNonce", 0]);
        assert.isUndefined(error.cause);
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
      const other = "0x02" as Hex.Hex;
      node.has.set(1, other);
      yield* send(open);
      node.forget(1);
      const fiber = yield* Effect.forkChild(send(open));
      yield* TestClock.adjust("1 second");
      assert.strictEqual(node.sends.length, 2);
      node.has.set(1, other);
      yield* TestClock.adjust("500 millis");
      assert.deepStrictEqual((yield* Fiber.join(fiber)).nonces, [3]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is filled in the same submission as calls that set no nonce", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send({ ...set, nonce: 1 });
      const fiber = yield* Effect.forkChild(
        sent(alice.address, [pay(bob.address), pay(bob.address)], {
          fields: [{ ...set, nonce: 0 }, set],
        }),
      );
      yield* TestClock.adjust("3 seconds");
      assert.deepStrictEqual((yield* Fiber.join(fiber)).nonces, [0, 2]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is not known when the node does not count: the send fails as it did", () => {
    const node = pool();
    return Effect.gen(function* () {
      yield* send();
      node.state.counts = false;
      const error = yield* refused();
      assert.strictEqual(error.message, "no count today");
      // with nothing to ask, the send is not concerned
      yield* TestClock.adjust("10 seconds");
      assert.deepStrictEqual((yield* send()).nonces, [1]);
      assert.deepStrictEqual(node.logs, []);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

it.effect("a signer from a key that is redacted logs neither the key nor the bytes", () => {
  const node = pool();
  return Effect.gen(function* () {
    yield* send();
    node.forget(0);
    yield* send(open);
    const logged = node.logs.join("\n");
    assert.notInclude(logged, alice.hex.slice(2));
    assert.notInclude(logged, node.sends[0]!.slice(2));
  }).pipe(node.provide, Effect.provide(Signer.privateKey(Redacted.make(alice.hex))));
});
