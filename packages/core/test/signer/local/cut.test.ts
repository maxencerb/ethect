import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { parseTransaction } from "viem";
import { RpcError, Signer, Tx } from "../../../src/index.ts";
import { handed, Synced } from "../../../src/internal/synced.ts";
import type * as Receipt from "../../../src/rpc/shapes/chain/Receipt.ts";
import * as Counter from "../../../src/signer/local/counter.ts";
import { heldFor } from "../../../src/tx/sync.ts";
import { simple7702 } from "../../fixtures/delegates.ts";
import { Alice, alice, ANVIL, bob, keyOf, pay } from "./kit.ts";
import { nonceOf, pool, send, set, valueOf } from "./pool.ts";

// A send that is cut once its bytes left: by a timeout, a race or a scope that closes. The program
// has no pending of it, and the node may have it. This node counts without its pool, as some do:
// its count alone would give the nonce to the next payment, which would take its place.

const HASH = "eth_getTransactionByHash";
const COUNT = "eth_getTransactionCount";

/** A node that shows what is in its pool, and does not count it. */
const uncounted = () => {
  const node = pool();
  Object.assign(node.state, { count: 0, shows: true });
  return node;
};

/** The same payment, with an answer that is held until its block, for a minute. */
const held = <A, E, R>(sending: Effect.Effect<A, E, R>) =>
  Effect.suspend(() =>
    Effect.provideService(sending, Synced, { receipts: new Map(), first: heldFor("1 minute") }),
  );

/** A payment that takes two nonces: its own, and that of its authorization. */
const delegating = Tx.submit(pay(bob.address), { fields: set }).pipe(
  Tx.delegate(simple7702.address),
);

/** Cuts an effect after a second. */
const cut = <A, E, R>(sending: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(sending);
    yield* TestClock.adjust("1 second");
    assert.isUndefined(fiber.pollUnsafe());
    yield* Fiber.interrupt(fiber);
  });

const Fast = Signer.privateKey(keyOf(alice), { nonces: Signer.Nonces.pipelined({ inFlight: 4 }) });

/** The ways a send is cut: while its answer is held, and in its round trip. */
const ways = [
  ["held by the node", held],
  ["in its round trip", <A, E, R>(sending: Effect.Effect<A, E, R>) => sending],
] as const;

for (const [strategy, layer] of [
  ["Nonces.serial", Alice],
  ["Nonces.pipelined", Fast],
] as const) {
  for (const [where, by] of ways) {
    describe(`${strategy}, a send that is cut ${where}`, () => {
      it.effect("and that the node has: its nonce is nobody else's", () => {
        const node = uncounted();
        node.state.answersIn = 5_000;
        // it could be filled
        node.state.price = "0x3b9aca00";
        return Effect.gen(function* () {
          yield* cut(by(send(set, 1n)));
          node.state.answersIn = 0;
          const asked = yield* node.asks(send(set, 2n));
          assert.deepStrictEqual(asked, [COUNT, HASH, "eth_sendRawTransaction"]);
          yield* TestClock.adjust("3 seconds");
          assert.deepStrictEqual(node.paid(), [1n, 2n]);
          // it is kept as any other: nobody asks for it again
          assert.deepStrictEqual((yield* send(set, 3n)).nonces, [2]);
          assert.strictEqual(node.count(HASH), 1);
          assert.strictEqual(node.sends.length, 3);
        }).pipe(node.provide, Effect.provide(layer));
      });

      it.effect("and that the node does not have: its nonce is the next one's", () => {
        const node = uncounted();
        node.state.answersIn = 5_000;
        return Effect.gen(function* () {
          yield* cut(by(send(set, 1n)));
          // it was lost on its way
          node.has.clear();
          node.state.answersIn = 0;
          assert.deepStrictEqual((yield* send(set, 2n)).nonces, [0]);
          assert.deepStrictEqual(node.paid(), [2n]);
          assert.deepStrictEqual(node.sends.map(valueOf), [1n, 2n]);
          assert.strictEqual(node.count(HASH), 1);
        }).pipe(node.provide, Effect.provide(layer));
      });

      it.effect("and nobody says whether the node has it: the next send fails, unsent", () => {
        const node = uncounted();
        node.state.answersIn = 5_000;
        return Effect.gen(function* () {
          yield* cut(by(send(set, 1n)));
          node.state.answersIn = 0;
          node.state.shows = RpcError.fromWire({ code: -32000, message: "not today" });
          const next = yield* Effect.forkChild(Effect.exit(send(set, 2n)));
          yield* TestClock.adjust("3 minutes");
          assert.isTrue(Exit.isFailure(yield* Fiber.join(next)));
          assert.strictEqual(node.sends.length, 1);
          // and it is known once somebody says so
          node.state.shows = true;
          assert.deepStrictEqual((yield* send(set, 2n)).nonces, [1]);
          assert.deepStrictEqual(node.paid(), [1n, 2n]);
        }).pipe(node.provide, Effect.provide(layer));
      });
    });
  }
}

describe("a send that is cut", () => {
  it.effect("and is kept: the node that loses it later gets the same bytes", () => {
    const node = uncounted();
    node.state.answersIn = 5_000;
    return Effect.gen(function* () {
      yield* cut(send(set, 1n));
      node.state.answersIn = 0;
      yield* send(set, 2n);
      const [first] = node.sends;
      yield* node.forget(0, 1);
      yield* send({ ...set, gas: undefined }, 3n);
      assert.strictEqual(node.has.get(0), first);
      assert.deepStrictEqual(node.paid(), [1n, 2n, 3n]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("and delegates: the nonce of its authorization is taken too", () => {
    const node = uncounted();
    node.state.answersIn = 5_000;
    return Effect.gen(function* () {
      yield* cut(held(delegating));
      assert.strictEqual(parseTransaction(node.sends[0]!).authorizationList?.[0]?.nonce, 1);
      node.state.answersIn = 0;
      const counter = yield* Counter.of(alice.address, ANVIL);
      assert.strictEqual(yield* Counter.peek(counter), 2);
      // looking keeps nothing: the next send asks for itself
      assert.strictEqual(counter.cut.length, 1);
      assert.deepStrictEqual((yield* send(set, 2n)).nonces, [2]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("and delegates, and never arrived: both nonces are given back", () => {
    const node = uncounted();
    node.state.answersIn = 5_000;
    return Effect.gen(function* () {
      yield* cut(held(delegating));
      node.has.clear();
      node.state.answersIn = 0;
      assert.deepStrictEqual((yield* send(set, 2n)).nonces, [0]);
      assert.deepStrictEqual((yield* send(set, 3n)).nonces, [1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is not asked about once it is mined: the count is past it", () => {
    const node = uncounted();
    node.state.answersIn = 5_000;
    return Effect.gen(function* () {
      yield* cut(send(set, 1n));
      node.state.answersIn = 0;
      node.state.count = 1;
      assert.deepStrictEqual((yield* send(set, 2n)).nonces, [1]);
      assert.strictEqual(node.count(HASH), 0);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("is forgotten by Nonces.reset", () => {
    const node = uncounted();
    node.state.answersIn = 5_000;
    return Effect.gen(function* () {
      yield* cut(send(set, 1n));
      node.state.answersIn = 0;
      yield* Signer.Nonces.reset(alice.address);
      assert.deepStrictEqual((yield* send(set, 2n)).nonces, [0]);
      assert.strictEqual(node.count(HASH), 0);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("and by what is sent at its nonce on purpose", () => {
    const node = uncounted();
    node.state.answersIn = 5_000;
    return Effect.gen(function* () {
      yield* cut(send(set, 1n));
      node.state.answersIn = 0;
      yield* send({ ...set, nonce: 0 }, 2n);
      assert.deepStrictEqual((yield* send(set, 3n)).nonces, [1]);
      assert.deepStrictEqual(node.paid(), [2n, 3n]);
      assert.strictEqual(node.count(HASH), 0);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("before it is signed leaves nothing to ask about", () => {
    const node = uncounted();
    node.state.measuresIn = 5_000;
    return Effect.gen(function* () {
      const { gas: _, ...open } = set;
      yield* cut(send(open, 1n));
      node.state.measuresIn = 0;
      assert.deepStrictEqual((yield* send(set, 2n)).nonces, [0]);
      assert.strictEqual(node.count(HASH), 0);
      assert.deepStrictEqual(node.sends.map(nonceOf), [0]);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("a request that is held, and refused", () => {
  const refusing = (first: RpcError.RpcError) => {
    const node = pool();
    const answers = [first, RpcError.fromWire({ code: -32000, message: "insufficient funds" })];
    node.state.refuses = () => answers.shift();
    return node;
  };

  it.effect("then refused the usual way: nothing was sent", () => {
    const node = refusing(RpcError.fromWire({ code: 12, message: "not on this plan" }));
    return Effect.gen(function* () {
      assert.include((yield* Effect.flip(held(send()))).message, "insufficient funds");
      assert.deepStrictEqual((yield* send()).nonces, [0]);
    }).pipe(node.provide, Effect.provide(Alice));
  });

  it.effect("in the words of a lost answer, then refused: it may have been taken", () => {
    const node = refusing(RpcError.fromWire({ code: -32603, message: "upstream timeout" }));
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* held(send())).nonces, [0]);
      assert.strictEqual(node.count(HASH), 1);
      assert.strictEqual(node.sends[0], node.sends[1]);
    }).pipe(node.provide, Effect.provide(Alice));
  });
});

describe("what does not wait for its block", () => {
  it.effect("the empty transaction that fills a nonce, in a program that says Tx.sync", () => {
    const node = pool();
    node.state.price = "0x3b9aca00";
    node.state.refuses = (raw) => (valueOf(raw) === 1n ? "transaction underpriced" : undefined);
    node.state.answersIn = 100;
    return Effect.gen(function* () {
      const both = Effect.all([Effect.exit(held(send(set, 1n))), send(set, 2n)], {
        concurrency: "unbounded",
      });
      const sending = yield* Effect.forkChild(both);
      yield* TestClock.adjust("3 seconds");
      // held, it would have no answer here
      assert.isDefined(sending.pollUnsafe());
      assert.deepStrictEqual(node.paid(), [0n, 2n]);
    }).pipe(node.provide, Effect.provide(Fast));
  });

  it.effect("a receipt that came is taken once: the next look asks the node", () => {
    const hash = `0x${"11".repeat(32)}` as const;
    const receipts = new Map([[hash, { transactionHash: hash } as Receipt.Receipt]]);
    return Effect.gen(function* () {
      assert.strictEqual((yield* handed(hash))?.transactionHash, hash);
      assert.isUndefined(yield* handed(hash));
    }).pipe(Effect.provideService(Synced, { receipts }));
  });
});
