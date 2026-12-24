import { assert, describe, it } from "@effect/vitest";
import { Clock, Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { keccak256 } from "viem";
import { type Hex, RpcError, Transport, TransportError, Tx } from "../../../src/index.ts";
import { Eth } from "../../../src/rpc.ts";
import { written } from "../../harness/leaks.ts";
import { Alice, alice, bob, pay, sent, submit } from "./kit.ts";

const unreachable = new TransportError.TransportError({
  reason: { _tag: "Unreachable" },
  message: "The node could not be reached",
});

const refusal = (message: string) => RpcError.fromWire({ code: -32000, message });

/** Every field set: the signer asks the node for its chain and the account's count, and sends. */
const transaction = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };

/**
 * A node a test writes. `send` is what it answers `eth_sendRawTransaction`
 * with, and `count` what it says of the account. It knows no transaction by
 * its hash unless `knows` says so.
 */
const node = (script: {
  readonly send: (raw: Hex.Hex) => Effect.Effect<unknown, Transport.Error>;
  readonly count?: () => number;
  readonly knows?: () => boolean | Transport.Error;
}) => {
  const sends: Array<{ readonly raw: Hex.Hex; readonly at: number }> = [];
  const asked: Array<string> = [];
  const transport = Transport.Transport.of({
    request: (method, params) =>
      Effect.gen(function* () {
        asked.push(method);
        const [first] = params as ReadonlyArray<unknown>;
        switch (method) {
          case "eth_chainId":
            return "0x7a69";
          case "eth_getTransactionCount":
            return `0x${(script.count?.() ?? 0).toString(16)}`;
          case "eth_getTransactionByHash": {
            const knows = script.knows?.() ?? false;
            if (typeof knows !== "boolean") return yield* Effect.fail(knows);
            return knows ? { hash: first } : null;
          }
          case "eth_sendRawTransaction": {
            const raw = first as Hex.Hex;
            sends.push({ raw, at: yield* Clock.currentTimeMillis });
            return yield* script.send(raw);
          }
          default:
            return yield* RpcError.fromWire({ code: -32601, message: `no method ${method}` });
        }
      }),
  });
  return {
    sends,
    /** How many times a method was asked. */
    count: (method: string) => asked.filter((name) => name === method).length,
    provide: Effect.provideService(Transport.Transport, transport),
  };
};

const send = sent(alice.address, [pay(bob.address)], { fields: transaction });

describe("a node that does not answer", () => {
  it.effect(
    "is sent the same bytes again: 200 ms, then twice as long up to 5 s, for 2 minutes",
    () =>
      Effect.gen(function* () {
        const down = node({ send: () => Effect.fail(unreachable) });
        const start = yield* Clock.currentTimeMillis;
        const fiber = yield* Effect.forkChild(Effect.flip(send).pipe(down.provide));
        yield* TestClock.adjust("199 millis");
        assert.strictEqual(down.sends.length, 1);
        yield* TestClock.adjust("1 millis");
        assert.strictEqual(down.sends.length, 2);
        yield* TestClock.adjust("3 minutes");
        const error = yield* Fiber.join(fiber);
        assert.strictEqual(error, unreachable);

        const times = down.sends.map(({ at }) => at - start);
        const waits = times.slice(1).map((at, index) => at - times[index]!);
        assert.deepStrictEqual(waits.slice(0, 6), [200, 400, 800, 1600, 3200, 5000]);
        assert.isTrue(waits.slice(6).every((wait) => wait === 5000));
        // it gave up after two minutes, not before and not long after
        assert.isAbove(times.at(-1)!, 110_000);
        assert.isAtMost(times.at(-1)!, 125_000);
        assert.strictEqual(new Set(down.sends.map(({ raw }) => raw)).size, 1);
        // the key is in nothing the failure holds
        assert.notInclude(written(error), alice.hex.slice(2));
      }).pipe(Effect.provide(Alice)),
  );

  it.effect("keeps its nonce: the count is read again before the next one is taken", () =>
    Effect.gen(function* () {
      let up = false;
      let count = 0;
      const flaky = node({
        send: (raw) => (up ? Effect.succeed(keccak256(raw)) : Effect.fail(unreachable)),
        count: () => count,
      });
      yield* Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.flip(send));
        yield* TestClock.adjust("3 minutes");
        assert.strictEqual(yield* Fiber.join(fiber), unreachable);
        assert.strictEqual(flaky.count("eth_getTransactionCount"), 1);

        // the node is back, and never got it: the nonce is free
        up = true;
        assert.deepStrictEqual((yield* send).nonces, [0]);
        assert.strictEqual(flaky.count("eth_getTransactionCount"), 2);
        // and once accepted, the counter is the truth again
        count = 1;
        assert.deepStrictEqual((yield* send).nonces, [1]);
        assert.strictEqual(flaky.count("eth_getTransactionCount"), 2);
      }).pipe(flaky.provide);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("and when it did get the bytes, the count says so: the next nonce is past them", () =>
    Effect.gen(function* () {
      let up = false;
      const deaf = node({
        send: (raw) => (up ? Effect.succeed(keccak256(raw)) : Effect.fail(unreachable)),
        // the transaction arrived, and is mined by the time the node is asked again
        count: () => (up ? 1 : 0),
      });
      yield* Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.flip(send));
        yield* TestClock.adjust("3 minutes");
        yield* Fiber.join(fiber);
        up = true;
        assert.deepStrictEqual((yield* send).nonces, [1]);
      }).pipe(deaf.provide);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("or is over its rate: the bytes are sent again, the same", () =>
    Effect.gen(function* () {
      const answers = [
        RpcError.fromWire({ code: -32005, message: "rate limit exceeded" }),
        RpcError.fromWire({ code: 429, message: "Too many requests" }, { status: 429 }),
      ];
      const busy = node({
        send: (raw) => {
          const refused = answers.shift();
          return refused === undefined ? Effect.succeed(keccak256(raw)) : Effect.fail(refused);
        },
      });
      const fiber = yield* Effect.forkChild(send.pipe(busy.provide));
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual((yield* Fiber.join(fiber)).nonces, [0]);
      assert.strictEqual(busy.sends.length, 3);
      assert.strictEqual(new Set(busy.sends.map(({ raw }) => raw)).size, 1);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect.each([{ _tag: "Closed" }, { _tag: "WrongChain", expected: 31337, actual: 1 }] as const)(
    "is not sent anything more by a transport that is $_tag",
    (reason) =>
      Effect.gen(function* () {
        const closed = new TransportError.TransportError({ reason, message: reason._tag });
        const gone = node({ send: () => Effect.fail(closed) });
        assert.strictEqual(yield* Effect.flip(send).pipe(gone.provide), closed);
        assert.strictEqual(gone.sends.length, 1);
      }).pipe(Effect.provide(Alice)),
  );

  it.effect("is not sent a request that could not be written twice", () =>
    Effect.gen(function* () {
      const unwritable = new TransportError.TransportError({
        reason: { _tag: "Unserializable" },
        message: "The request cannot be written as JSON",
      });
      const broken = node({ send: () => Effect.fail(unwritable) });
      assert.strictEqual(yield* Effect.flip(send).pipe(broken.provide), unwritable);
      assert.strictEqual(broken.sends.length, 1);
    }).pipe(Effect.provide(Alice)),
  );

  describe("and then answers: the first may be in a block", () => {
    const busy = RpcError.fromWire({ code: -32005, message: "rate limited" });
    const refusals = [
      refusal("insufficient funds for gas * price + value"),
      refusal("nonce too low: next nonce 1, tx nonce 0"),
      refusal("transaction underpriced"),
      refusal("a sentence nobody knows"),
    ];

    /** A node that takes the bytes and loses the answer, then answers `then`. */
    const losing = (then: Transport.Error, knows: () => boolean | Transport.Error) => {
      let answers = 0;
      return node({
        send: () => Effect.fail(answers++ === 0 ? unreachable : then),
        knows,
        count: () => 1,
      });
    };

    it.effect("whatever it says, the node that has the transaction gives its hash", () =>
      Effect.gen(function* () {
        for (const then of refusals) {
          const flaky = losing(then, () => true);
          const fiber = yield* Effect.forkChild(send.pipe(flaky.provide));
          yield* TestClock.adjust("200 millis");
          const pending = yield* Fiber.join(fiber);
          assert.deepStrictEqual(pending.hashes, [keccak256(flaky.sends[0]!.raw)], then.message);
          assert.strictEqual(flaky.sends.length, 2);
        }
      }).pipe(Effect.provide(Alice)),
    );

    it.effect(
      "a node that does not have it may be behind: the lost answer, and no other nonce",
      () =>
        Effect.gen(function* () {
          for (const then of refusals) {
            for (const lookup of [false, busy, unreachable]) {
              const flaky = losing(then, () => lookup);
              yield* Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(Effect.flip(send));
                yield* TestClock.adjust("200 millis");
                assert.strictEqual(yield* Fiber.join(fiber), unreachable, then.message);
                // the same bytes both times: nothing was signed again
                assert.strictEqual(flaky.sends.length, 2);
                assert.strictEqual(new Set(flaky.sends.map(({ raw }) => raw)).size, 1);
                // the counter is in doubt: the next send asks for the count
                const before = flaky.count("eth_getTransactionCount");
                yield* Effect.flip(send);
                assert.isAbove(flaky.count("eth_getTransactionCount"), before);
              }).pipe(flaky.provide);
            }
          }
        }).pipe(Effect.provide(Alice)),
    );

    it.effect("the first answer that was lost is the one said, when two are", () =>
      Effect.gen(function* () {
        const later = new TransportError.TransportError({
          reason: { _tag: "HttpStatus", status: 429, body: "" },
          message: "Too many requests",
        });
        // a node over its rate did not take the bytes: it says nothing of those before
        for (const then of [later, busy]) {
          let answers = 0;
          const flaky = node({ send: () => Effect.fail(answers++ === 0 ? unreachable : then) });
          const fiber = yield* Effect.forkChild(Effect.flip(send).pipe(flaky.provide));
          yield* TestClock.adjust("3 minutes");
          assert.strictEqual(yield* Fiber.join(fiber), unreachable);
          assert.isAbove(flaky.sends.length, 20);
        }
      }).pipe(Effect.provide(Alice)),
    );
  });

  it.effect("a send that is cut short leaves a doubt too", () =>
    Effect.gen(function* () {
      let hangs = true;
      const slow = node({
        send: (raw) => (hangs ? Effect.never : Effect.succeed(keccak256(raw))),
      });
      yield* Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(send);
        yield* TestClock.adjust("1 second");
        assert.strictEqual(slow.sends.length, 1);
        yield* Fiber.interrupt(fiber);
        hangs = false;
        // the lock is free, and the node says where the account stands
        assert.deepStrictEqual((yield* send).nonces, [0]);
        assert.strictEqual(slow.count("eth_getTransactionCount"), 2);
      }).pipe(slow.provide);
    }).pipe(Effect.provide(Alice)),
  );
});

describe("a node that answers", () => {
  it.effect("a broadcast of the JSON-RPC layer as it is: an answer that is no hash is none", () =>
    Effect.gen(function* () {
      // The relay takes the bytes and answers with no hash. Sent the same bytes again, it has them.
      let answers = 0;
      const relay = node({
        send: () =>
          answers++ === 0 ? Effect.succeed("accepted") : Effect.fail(refusal("already known")),
        knows: () => true,
      });
      // `Eth.sendRawTransaction` and nothing around it: its `CodecError` is the signer's to read.
      const plain = Tx.Broadcast.of({ send: (raw) => Eth.sendRawTransaction(raw) });
      const fiber = yield* Effect.forkChild(
        send.pipe(Effect.provideService(Tx.Broadcast, plain), relay.provide),
      );
      yield* TestClock.adjust("200 millis");
      const pending = yield* Fiber.join(fiber);
      assert.deepStrictEqual(
        relay.sends.map(({ raw }) => raw),
        [relay.sends[0]!.raw, relay.sends[0]!.raw],
      );
      assert.deepStrictEqual(pending.hashes, [keccak256(relay.sends[0]!.raw)]);
      assert.deepStrictEqual(pending.nonces, [0]);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect('"already known" is believed of a node that has the transaction', () =>
    Effect.gen(function* () {
      const has = node({ send: () => Effect.fail(refusal("already known")), knows: () => true });
      const pending = yield* send.pipe(has.provide);
      assert.deepStrictEqual(pending.hashes, [keccak256(has.sends[0]!.raw)]);
      assert.deepStrictEqual(pending.nonces, [0]);
      assert.strictEqual(has.sends.length, 1);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect(
    '"already known" of what it does not show: the same bytes for 15 s, then the hash',
    () =>
      Effect.gen(function* () {
        // a private relay hides it, and one that cannot be asked says nothing of it
        for (const lookup of [false, unreachable]) {
          const relay = node({
            send: () => Effect.fail(refusal("already known")),
            knows: () => lookup,
          });
          const start = yield* Clock.currentTimeMillis;
          const fiber = yield* Effect.forkChild(send.pipe(relay.provide));
          yield* TestClock.adjust("14 seconds");
          assert.isUndefined(fiber.pollUnsafe());
          yield* TestClock.adjust("10 seconds");
          const pending = yield* Fiber.join(fiber);
          assert.deepStrictEqual(pending.hashes, [keccak256(relay.sends[0]!.raw)]);
          assert.strictEqual(new Set(relay.sends.map(({ raw }) => raw)).size, 1);
          const times = relay.sends.map(({ at }) => at - start);
          const waits = times.slice(1).map((at, index) => at - times[index]!);
          assert.deepStrictEqual(waits.slice(0, 6), [200, 400, 800, 1600, 3200, 5000]);
          assert.isAbove(times.at(-1)!, 11_000);
        }
      }).pipe(Effect.provide(Alice)),
  );

  it.effect('"already known" of what it has just refused: the refusal, once it says it again', () =>
    Effect.gen(function* () {
      const nethermind = (then: string, knows: () => boolean | Transport.Error = () => false) => {
        let blocks = 0;
        return node({
          send: () => Effect.fail(refusal(blocks++ < 3 ? "already known" : then)),
          knows,
        });
      };
      const outcome = Effect.fnUntraced(function* (chain: ReturnType<typeof node>) {
        const fiber = yield* Effect.forkChild(Effect.result(send).pipe(chain.provide));
        yield* TestClock.adjust("20 seconds");
        return yield* Fiber.join(fiber);
      });
      const poor = yield* outcome(nethermind("insufficient funds"));
      assert(poor._tag === "Failure" && poor.failure._tag === "SignerError");
      assert.strictEqual(poor.failure.reason, "InsufficientFunds");
      // its nonce is used by then: what the node had is in a block
      const used = yield* outcome(nethermind("nonce too low"));
      assert.strictEqual(used._tag, "Success");
      // and a node that cannot be asked says nothing
      const deaf = yield* outcome(nethermind("insufficient funds", () => unreachable));
      assert(deaf._tag === "Failure");
      assert.strictEqual(deaf.failure._tag, "TransportError");
    }).pipe(Effect.provide(Alice)),
  );

  it.effect('"nonce too low" for a transaction the node has is that transaction, mined', () =>
    Effect.gen(function* () {
      const mined = node({
        send: () => Effect.fail(refusal("nonce too low: next nonce 1, tx nonce 0")),
        knows: () => true,
      });
      const pending = yield* send.pipe(mined.provide);
      assert.deepStrictEqual(pending.nonces, [0]);
      assert.strictEqual(mined.sends.length, 1);
      assert.strictEqual(mined.count("eth_getTransactionByHash"), 1);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("refused after an attempt that certainly did not arrive: refused, with no hash", () =>
    Effect.gen(function* () {
      const untaken = [
        RpcError.fromWire({ code: 429, message: "Too many requests" }, { status: 429 }),
        new TransportError.TransportError({
          reason: { _tag: "Unreachable", unsent: true },
          message: "The node could not be reached",
        }),
      ];
      for (const first of untaken) {
        const refused = refusal("insufficient funds for gas * price + value");
        let answers = 0;
        const busy = node({ send: () => Effect.fail(answers++ === 0 ? first : refused) });
        const fiber = yield* Effect.forkChild(Effect.flip(send).pipe(busy.provide));
        yield* TestClock.adjust("200 millis");
        const error = yield* Fiber.join(fiber);
        assert(error._tag === "SignerError");
        assert.strictEqual(error.reason, "InsufficientFunds");
        assert.lengthOf(busy.sends, 2);
      }
    }).pipe(Effect.provide(Alice)),
  );

  it.effect('"nonce too low", and nobody says whose it is: a lost answer, and no other nonce', () =>
    Effect.gen(function* () {
      for (const lookup of [unreachable, refusal("rate limited")]) {
        const vague = node({
          send: () => Effect.fail(refusal("nonce too low")),
          knows: () => lookup,
          count: () => 5,
        });
        const error = yield* Effect.flip(send).pipe(vague.provide);
        assert(error._tag === "TransportError");
        assert.strictEqual(error.cause, lookup);
        assert.include(error.message, "nonce too low");
        assert.strictEqual(vague.sends.length, 1);
      }
    }).pipe(Effect.provide(Alice)),
  );

  it.effect('"nonce too low" twice: the count is read again, one more try, and no more', () =>
    Effect.gen(function* () {
      const taken = node({
        send: () => Effect.fail(refusal("nonce too low")),
        count: () => 5,
      });
      const error = yield* Effect.flip(send).pipe(taken.provide);
      assert.strictEqual(error._tag, "RpcError");
      assert.strictEqual(taken.sends.length, 2);
      assert.strictEqual(taken.count("eth_getTransactionCount"), 2);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect(
    "one that keeps a single transaction of an account is asked until the other is mined",
    () =>
      Effect.gen(function* () {
        const text = "in-flight transaction limit reached for delegated accounts";
        let busy = true;
        const one = node({
          send: (raw) => (busy ? Effect.fail(refusal(text)) : Effect.succeed(keccak256(raw))),
        });
        const fiber = yield* Effect.forkChild(send.pipe(one.provide));
        yield* TestClock.adjust("10 seconds");
        const waiting = one.sends.length;
        assert.isAbove(waiting, 4);
        busy = false;
        yield* TestClock.adjust("5 seconds");
        const pending = yield* Fiber.join(fiber);
        assert.deepStrictEqual(pending.nonces, [0]);
        assert.strictEqual(one.sends.length, waiting + 1);
        // always the same bytes
        assert.strictEqual(new Set(one.sends.map(({ raw }) => raw)).size, 1);
      }).pipe(Effect.provide(Alice)),
  );

  it.effect("and when it is never mined, that is the refusal, and the nonce is free", () =>
    Effect.gen(function* () {
      let count = 0;
      const one = node({
        send: () =>
          Effect.sync(() => count++).pipe(
            Effect.andThen(Effect.fail(refusal("authority already reserved"))),
          ),
      });
      const fiber = yield* Effect.forkChild(Effect.flip(send).pipe(one.provide));
      yield* TestClock.adjust("3 minutes");
      const error = yield* Fiber.join(fiber);
      assert.strictEqual(error._tag, "RpcError");
      assert.match(error.message, /authority already reserved/);
      assert.isAbove(count, 20);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("any other refusal is not tried again, and gives the nonce back", () =>
    Effect.gen(function* () {
      let refuses = true;
      const picky = node({
        send: (raw) =>
          refuses
            ? Effect.fail(refusal("transaction underpriced"))
            : Effect.succeed(keccak256(raw)),
        count: () => 3,
      });
      yield* Effect.gen(function* () {
        const error = yield* Effect.flip(
          submit(alice.address, [pay(bob.address)], { fields: transaction }),
        );
        assert.strictEqual(error._tag === "SignerError" && error.reason, "FeeTooLow");
        assert.isTrue(error.message.endsWith(": transaction underpriced"), error.message);
        assert.strictEqual(picky.sends.length, 1);
        refuses = false;
        assert.deepStrictEqual((yield* send).nonces, [3]);
        assert.strictEqual(picky.count("eth_getTransactionCount"), 1);
      }).pipe(picky.provide);
    }).pipe(Effect.provide(Alice)),
  );
});
