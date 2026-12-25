import { assert, describe, it } from "@effect/vitest";
import { Clock, Effect, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";
import { keccak256, parseTransaction } from "viem";
import { RpcError, Signer, Tx } from "../../../src/index.ts";
import * as Lookout from "../../../src/internal/lookout.ts";
import { handed, Synced } from "../../../src/internal/synced.ts";
import type * as Receipt from "../../../src/rpc/shapes/chain/Receipt.ts";
import * as Counter from "../../../src/signer/local/counter.ts";
import { heldFor } from "../../../src/tx/sync.ts";
import { simple7702 } from "../../fixtures/delegates.ts";
import { Alice, alice, ANVIL, bob, keyOf, pay } from "./kit.ts";
import * as Ledger from "./ledger.ts";
import { instead, open, pool, send, set, valueOf } from "./pool.ts";

// A send that is cut once its bytes left: by a timeout, a race or a scope that closes. The program
// has no pending of it, and may sign the payment again: the node may have the first one, and it is
// never sent to it again.

const HASH = "eth_getTransactionByHash";
const COUNT = "eth_getTransactionCount";
const SEND = "eth_sendRawTransaction";

/** A node that shows what is in its pool, and counts it when `counts`: some do not. */
const showing = (counts: boolean) => {
  const node = pool();
  Object.assign(node.state, { shows: true, price: "0x3b9aca00", ...(!counts && { count: 0 }) });
  return node;
};
type Node = ReturnType<typeof showing>;

/** The same payment, with an answer that is held until its block, for a minute. */
const held = <A, E, R>(sending: Effect.Effect<A, E, R>) =>
  Effect.suspend(() =>
    Effect.provideService(sending, Synced, { receipts: new Map(), first: heldFor("1 minute") }),
  );

/** A payment that takes two nonces: its own, and that of its authorization. */
const delegating = (fields: Tx.Fields = set) =>
  Tx.submit(pay(bob.address, 100n), { fields }).pipe(Tx.delegate(simple7702.address));

/** Runs an effect to its end, half a second at a time. */
const go = <A, E, R>(sending: Effect.Effect<A, E, R>, seconds = 200) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(sending);
    for (let half = 0; half < 2 * seconds && fiber.pollUnsafe() === undefined; half++) {
      yield* TestClock.adjust("500 millis");
    }
    assert.isDefined(fiber.pollUnsafe(), "it does not end");
    return yield* Fiber.join(fiber);
  });

/** Cuts a send a second after it left. The node has it, unless it is `lost` on its way. */
const cut = Effect.fnUntraced(function* <A, E, R>(
  node: Node,
  sending: Effect.Effect<A, E, R>,
  isLost = false,
) {
  node.state.answersIn = 5_000;
  const had = new Map(node.has);
  const fiber = yield* Effect.forkChild(sending);
  yield* TestClock.adjust("1 second");
  assert.isUndefined(fiber.pollUnsafe());
  yield* Fiber.interrupt(fiber);
  node.state.answersIn = 0;
  if (!isLost) return;
  node.has.clear();
  for (const [nonce, raw] of had) node.has.set(nonce, raw);
});

/** Enough to take the place of anything here. */
const more = { maxFeePerGas: 2n * 10n ** 12n, maxPriorityFeePerGas: 2n * 10n ** 11n };

/** Pays, and gives the nonce. */
const pays = (value: bigint, fields: Tx.Fields = open) =>
  Effect.map(go(send(fields, value)), ({ nonces }) => nonces?.[0]);

/** How many times what pays that much was sent. */
const timesSent = (node: Node, value: bigint) =>
  node.sends.filter((raw) => valueOf(raw) === value).length;

const Fast = Signer.privateKey(keyOf(alice), {
  nonces: Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }),
});

/** The ways a send is cut: while its answer is held, and in its round trip. */
const ways = [
  ["held by the node", held],
  ["in its round trip", <A, E, R>(sending: Effect.Effect<A, E, R>) => sending],
] as const;

for (const [strategy, layer] of [
  ["Nonces.serial", Alice],
  ["Nonces.pipelined", Fast],
] as const) {
  /** A test on a node that counts its pool, or not. */
  const on = (counts: boolean, what: string, test: (node: Node) => Effect.Effect<void, any, any>) =>
    it.effect(what, () => {
      const node = showing(counts);
      return test(node).pipe(node.provide, Effect.provide(layer)) as Effect.Effect<void>;
    });

  for (const [where, by] of ways) {
    describe(`${strategy}, a send that is cut ${where}`, () => {
      on(false, "and that the node has: its nonce is nobody else's", (node) =>
        Effect.gen(function* () {
          yield* cut(node, by(send(set, 1n)));
          const asked = yield* node.asks(go(send(set, 2n)));
          assert.deepStrictEqual(asked, [COUNT, HASH, SEND]);
          yield* TestClock.adjust("3 seconds");
          assert.deepStrictEqual(node.paid(), [1n, 2n]);
          // the count is not in doubt any more: nothing is asked
          assert.deepStrictEqual(yield* node.asks(go(send(set, 3n))), [SEND]);
          assert.deepStrictEqual(node.paid(), [1n, 2n, 3n]);
        }),
      );

      on(false, "and that never arrived: its nonce is the next one's", (node) =>
        Effect.gen(function* () {
          yield* cut(node, by(send(set, 1n)), true);
          assert.strictEqual(yield* pays(2n, set), 0);
          assert.deepStrictEqual(node.paid(), [2n]);
          assert.deepStrictEqual(node.sends.map(valueOf), [1n, 2n]);
        }),
      );
    });
  }

  describe(`${strategy}, a send that is cut, and signed again`, () => {
    on(false, "the node had it when it was asked, and forgot it: paid once", (node) =>
      Effect.gen(function* () {
        yield* cut(node, send(set, 100n));
        assert.strictEqual(yield* pays(1n), 1);
        yield* node.forget(0);
        assert.strictEqual(yield* pays(100n), 0);
        assert.deepStrictEqual(node.paid(), [100n, 1n]);
        assert.strictEqual(timesSent(node, 100n), 2);
      }),
    );

    on(false, "the same, when a wait alone asked for it", (node) =>
      Effect.gen(function* () {
        const first = yield* go(send(set, 1n));
        const waiting = yield* Effect.forkChild(Effect.exit(Tx.wait(first)));
        yield* cut(node, send(set, 100n));
        for (let second = 0; second < 25; second++) yield* TestClock.adjust("1 second");
        node.has.delete(1);
        assert.strictEqual(yield* pays(100n), 1);
        assert.deepStrictEqual(node.paid(), [1n, 100n]);
        yield* Fiber.interrupt(waiting);
      }),
    );

    on(false, "it was to replace another one, and never arrived: neither comes back", (node) =>
      Effect.gen(function* () {
        yield* go(send(set, 1n));
        yield* cut(node, send(instead(0), 100n), true);
        // the node still has the first one
        assert.strictEqual(yield* pays(2n), 1);
        yield* node.forget(0);
        assert.strictEqual(yield* pays(100n), 0);
        assert.deepStrictEqual(node.paid(), [100n, 2n]);
        assert.strictEqual(timesSent(node, 1n), 1);
      }),
    );

    on(true, "the count was past it, and goes back: the next send has its nonce", (node) =>
      Effect.gen(function* () {
        yield* cut(node, send(set, 100n));
        assert.strictEqual(yield* pays(1n), 1);
        yield* node.forget(0);
        assert.strictEqual(yield* pays(100n), 0);
        assert.strictEqual(yield* pays(3n), 2);
        assert.deepStrictEqual(node.paid(), [100n, 1n, 3n]);
      }),
    );

    on(true, "it delegates, and the node counts it as one: both nonces come back", (node) =>
      Effect.gen(function* () {
        yield* cut(node, held(delegating()));
        node.state.count = 1;
        assert.strictEqual(parseTransaction(node.sends[0]!).authorizationList?.[0]?.nonce, 1);
        assert.strictEqual(yield* pays(1n), 2);
        yield* node.forget(0);
        node.state.count = 0;
        assert.strictEqual(yield* pays(100n), 0);
        // where several go at once, the second nonce is not left to the next send
        const isFilled = layer === Fast;
        assert.strictEqual(yield* pays(3n), isFilled ? 3 : 1);
        assert.deepStrictEqual(node.paid(), isFilled ? [100n, 0n, 1n, 3n] : [100n, 3n, 1n]);
      }),
    );

    on(false, "it arrives two seconds later: it is there, and not free", (node) =>
      Effect.gen(function* () {
        yield* cut(node, send(set, 100n), true);
        const next = yield* Effect.forkChild(send(set, 1n));
        yield* TestClock.adjust("2 seconds");
        assert.isUndefined(next.pollUnsafe());
        node.has.set(0, node.sends[0]!);
        assert.deepStrictEqual((yield* go(Fiber.join(next))).nonces, [1]);
        assert.deepStrictEqual(node.paid(), [100n, 1n]);
      }),
    );

    on(false, "a program that cuts every send after two seconds gets one out", (node) =>
      Effect.gen(function* () {
        yield* cut(node, send(set, 100n), true);
        const tries = Effect.timeoutOption(send(set, 100n), "2 seconds").pipe(
          Effect.repeat({ until: Option.isSome, times: 2 }),
        );
        assert.isTrue(Option.isSome((yield* go(tries)) as Option.Option<unknown>));
        assert.deepStrictEqual(node.paid(), [100n]);
      }),
    );
  });

  describe(`${strategy}, nobody says whether the node has what was cut`, () => {
    on(false, "the next send fails, unsent, and says what to do", (node) =>
      Effect.gen(function* () {
        yield* cut(node, send(set, 100n));
        node.state.shows = RpcError.fromWire({ code: -32601, message: "no such method." });
        const error = yield* Effect.flip(go(send(set, 1n)));
        assert.instanceOf(error, RpcError.RpcError);
        assert.strictEqual((error as RpcError.RpcError).code, -32601);
        assert.strictEqual((error as RpcError.RpcError).reason._tag, "MethodNotFound");
        assert.strictEqual(
          error.message,
          `The node does not say whether it has ${keccak256(node.sends[0]!)} (nonce 0), a send that was cut: no such method. Nothing else is sent until it does. To go on, send at that nonce with fields: { nonce: 0 }: only one of the two can be paid`,
        );
        assert.strictEqual(node.sends.length, 1);
        // as it says
        yield* go(send(instead(0), 2n));
        assert.strictEqual(yield* pays(3n, set), 1);
        assert.deepStrictEqual(node.paid(), [2n, 3n]);
      }),
    );
  });
}

describe("a send that is cut", () => {
  const on = (counts: boolean, what: string, test: (node: Node) => Effect.Effect<void, any, any>) =>
    it.effect(what, () => {
      const node = showing(counts);
      return test(node).pipe(node.provide, Effect.provide(Alice)) as Effect.Effect<void>;
    });

  on(false, "and delegates: the nonce of its authorization is taken too", (node) =>
    Effect.gen(function* () {
      yield* cut(node, held(delegating()));
      const counter = yield* Counter.of(alice.address, ANVIL);
      assert.strictEqual(yield* go(Counter.peek(counter)), 2);
      // looking changes nothing: the next send asks for itself
      assert.isTrue(Counter.inDoubt(counter));
      assert.strictEqual(yield* pays(2n, set), 2);
    }),
  );

  on(false, "and delegates: what takes its nonce alone gives the second one back", (node) =>
    Effect.gen(function* () {
      yield* cut(node, held(delegating()));
      assert.strictEqual(yield* pays(1n, set), 2);
      yield* go(send(instead(0), 2n));
      assert.strictEqual(yield* pays(3n, set), 1);
      assert.deepStrictEqual(node.paid(), [2n, 3n, 1n]);
    }),
  );

  for (const [verb, press] of [
    ["Tx.speedUp", Tx.speedUp],
    ["Tx.cancel", Tx.cancel],
  ] as const) {
    on(false, `is not replaced by ${verb} of a payment that had its nonce before`, (node) =>
      Effect.gen(function* () {
        const lost = yield* go(send(set, 1n));
        node.has.clear();
        yield* Lookout.tell({ hash: lost.hashes[0]!, nonce: 0, became: "lost" }, alice.address);
        yield* cut(node, send(set, 2n));
        assert.strictEqual(yield* go(press(lost, { fees: more })), lost);
        assert.deepStrictEqual(node.paid(), [2n]);
      }),
    );

    on(false, `was to replace a payment, and never arrived: ${verb} finds that one`, (node) =>
      Effect.gen(function* () {
        const first = yield* go(send(set, 1n));
        yield* cut(node, send(instead(0), 2n), true);
        // nobody knows yet whether the other one is there
        assert.strictEqual(yield* go(press(first, { fees: more })), first);
        assert.strictEqual(yield* pays(3n, set), 1);
        assert.notStrictEqual(yield* go(press(first, { fees: more })), first);
        assert.deepStrictEqual(node.paid(), [press === Tx.cancel ? 0n : 1n, 3n]);
      }),
    );

    on(false, `came after a ${verb} that was cut, and neither arrived: the payment waits`, (node) =>
      Effect.gen(function* () {
        const first = yield* go(send(set, 1n));
        yield* cut(node, press(first, { fees: more }), true);
        yield* cut(node, send({ ...set, ...more, nonce: 0 }, 2n), true);
        assert.strictEqual(yield* pays(3n, set), 1);
        assert.deepStrictEqual(node.paid(), [1n, 3n]);
        assert.notStrictEqual(yield* go(Tx.speedUp(first, { fees: more })), first);
      }),
    );
  }

  on(
    false,
    "and was a raise that was cut twenty times before: each hash is asked for once",
    (node) =>
      Effect.gen(function* () {
        const first = yield* go(send(set, 1n));
        for (let times = 0; times < 20; times++) {
          yield* cut(node, Tx.speedUp(first, { fees: more }), true);
        }
        yield* cut(node, send({ ...set, ...more, nonce: 0 }, 2n), true);
        const asked = yield* node.asks(pays(3n, set));
        // one look for the payment, which is there. Five for each of the two that are not: for three
        // seconds, they may arrive
        assert.strictEqual(asked.filter((method) => method === HASH).length, 11);
        assert.deepStrictEqual(node.paid(), [1n, 3n]);
      }),
  );

  on(false, "and delegates: what is sent at its second nonce since stays there", (node) =>
    Effect.gen(function* () {
      yield* cut(node, delegating(), true);
      yield* go(send(instead(1), 2n));
      assert.strictEqual(yield* pays(1n), 0);
      assert.strictEqual(yield* pays(3n), 2);
      assert.deepStrictEqual(node.paid(), [1n, 2n, 3n]);
    }),
  );

  on(false, "at the second nonce of one that delegates, which is raised: it stays there", (node) =>
    Effect.gen(function* () {
      const first = yield* go(delegating());
      yield* cut(node, send(instead(1), 1n));
      const raised = yield* go(Tx.speedUp(first, { fees: more }));
      assert.notStrictEqual(raised, first);
      // another program has the first nonce: the authorization is not used, and what was cut waits
      yield* Lookout.tell({ hash: raised.hashes[0]!, nonce: 0, became: "outrun" }, alice.address);
      Object.assign(node.state, { count: 1, mined: 1 });
      assert.strictEqual(yield* pays(2n, set), 2);
      assert.strictEqual(valueOf(node.has.get(1)!), 1n);
    }),
  );

  on(false, "was to replace one that delegates: both of its nonces are taken, then free", (node) =>
    Effect.gen(function* () {
      yield* go(delegating());
      yield* cut(node, send(instead(0), 1n), true);
      assert.strictEqual(yield* pays(2n), 2);
      yield* node.forget(0);
      assert.strictEqual(yield* pays(3n), 0);
      assert.strictEqual(yield* pays(4n), 1);
      assert.deepStrictEqual(node.paid(), [3n, 4n, 2n]);
    }),
  );

  on(
    false,
    "at a nonce the program chose, above one that is missing: the next one says it",
    (node) =>
      Effect.gen(function* () {
        yield* cut(node, send(instead(1), 1n));
        const error = yield* Effect.flip(go(send(open, 2n)));
        assert.instanceOf(error, Signer.Error);
        assert.deepStrictEqual((error as Signer.Error).reason, { _tag: "MissingNonce", nonce: 0 });
        assert.strictEqual(node.sends.length, 1);
      }),
  );

  on(false, "at a nonce the program chose: nobody is given it before the node is asked", (node) =>
    Effect.gen(function* () {
      yield* cut(node, send(instead(0), 1n));
      const counter = yield* Counter.of(alice.address, ANVIL);
      assert.strictEqual(Counter.take(counter), 1);
      assert.deepStrictEqual(counter.holes, []);
    }),
  );

  on(false, "and is not asked about while something else is on its way to its nonce", (node) =>
    Effect.gen(function* () {
      yield* cut(node, send(set, 1n));
      node.state.shows = RpcError.fromWire({ code: -32601, message: "no such method." });
      node.state.answersIn = 5_000;
      const instead0 = yield* Effect.forkChild(send(instead(0), 2n));
      yield* TestClock.adjust("1 second");
      node.state.answersIn = 0;
      assert.strictEqual(yield* pays(3n, set), 1);
      yield* go(Fiber.join(instead0));
      assert.deepStrictEqual(node.paid(), [2n, 3n]);
    }),
  );

  on(false, "and what is on its way to its nonce is refused: the nonce is free later", (node) =>
    Effect.gen(function* () {
      node.state.refuses = (raw) => (valueOf(raw) === 3n ? "transaction underpriced" : undefined);
      yield* cut(node, send(set, 1n), true);
      yield* send(instead(1), 2n);
      // it waits for what was cut to arrive, and something else leaves for that nonce meanwhile
      const waiting = yield* Effect.forkChild(send(set, 4n));
      yield* TestClock.adjust("1 second");
      node.state.answersIn = 5_000;
      const refused = yield* Effect.forkChild(Effect.exit(send(instead(0), 3n)));
      yield* TestClock.adjust("1 second");
      node.state.answersIn = 0;
      assert.deepStrictEqual((yield* go(Fiber.join(waiting))).nonces, [2]);
      yield* go(Fiber.join(refused));
      assert.strictEqual(yield* pays(5n, set), 0);
      assert.deepStrictEqual(node.paid(), [5n, 2n, 4n]);
    }),
  );

  on(false, "and delegates: what is on its way to its second nonce keeps it", (node) =>
    Effect.gen(function* () {
      yield* cut(node, delegating(), true);
      node.state.answersIn = 5_000;
      const second = yield* Effect.forkChild(send(instead(1), 2n));
      yield* TestClock.adjust("1 second");
      node.state.answersIn = 0;
      yield* send(instead(0), 1n);
      const counter = yield* Counter.of(alice.address, ANVIL);
      assert.isTrue(counter.taken.has(1));
      assert.deepStrictEqual(counter.holes, []);
      yield* go(Fiber.join(second));
    }),
  );

  on(false, "and delegates, and another one is mined at its nonce: the second is free", (node) =>
    Effect.gen(function* () {
      const first = yield* send(set, 1n);
      yield* cut(
        node,
        Tx.submit(pay(bob.address, 2n), { fields: instead(0) }).pipe(
          Tx.delegate(simple7702.address),
        ),
        true,
      );
      yield* send(instead(2), 3n);
      yield* Lookout.tell({ hash: first.hashes[0]!, nonce: 0, became: "mined" }, alice.address);
      Object.assign(node.state, { count: 1, mined: 1 });
      yield* TestClock.adjust("10 seconds");
      assert.strictEqual(yield* pays(4n), 1);
    }),
  );

  on(false, "was to replace one that delegates: both nonces come back at once", (node) =>
    Effect.gen(function* () {
      const counter = yield* Counter.of(alice.address, ANVIL);
      yield* go(delegating());
      yield* cut(node, send(instead(0), 1n), true);
      assert.strictEqual(yield* pays(2n), 2);
      yield* node.forget(0);
      yield* Counter.read(counter);
      assert.deepStrictEqual(counter.holes, [0, 1]);
    }),
  );

  on(false, "is one of what a wait looks for at the nonce, whatever takes its place", (node) =>
    Effect.gen(function* () {
      const counter = yield* Counter.of(alice.address, ANVIL);
      const looked = () => new Set(Counter.hashesAt(counter, 0));
      const hashOf = (index: number) => keccak256(node.sends[index]!);
      const first = yield* send(set, 1n);
      yield* cut(node, send(instead(0), 2n), true);
      assert.deepStrictEqual(looked(), new Set([hashOf(0), hashOf(1)]));
      // the node does not have the second one
      assert.strictEqual(yield* pays(3n, set), 1);
      assert.deepStrictEqual(looked(), new Set([hashOf(0)]));
      yield* cut(node, Tx.cancel(first, { fees: more }), true);
      assert.deepStrictEqual(looked(), new Set([hashOf(3), hashOf(0)]));
    }),
  );

  on(false, "and does not delegate: a batch asks for the code of the account as before", (node) =>
    Effect.gen(function* () {
      yield* cut(node, send(set, 1n));
      const counter = yield* Counter.of(alice.address, ANVIL);
      assert.deepStrictEqual(yield* node.asks(Counter.delegates(counter)), []);
      assert.isFalse(yield* Counter.delegates(counter));
    }),
  );

  on(
    true,
    "is forgotten once it is mined, by a program that cuts every one and waits for none",
    (node) =>
      Effect.gen(function* () {
        const counter = yield* Counter.of(alice.address, ANVIL);
        for (let sent = 0; sent < 70; sent++) {
          yield* cut(node, send(set, 1n));
          node.state.mined = sent;
        }
        assert.strictEqual(node.sends.length, 70);
        assert.isBelow(counter.cut.length, 10);
      }),
  );

  on(false, "is not asked about once it is mined: the count is past it", (node) =>
    Effect.gen(function* () {
      yield* cut(node, send(set, 1n));
      node.state.count = 1;
      assert.strictEqual(yield* pays(2n, set), 1);
      assert.strictEqual(node.count(HASH), 0);
    }),
  );

  on(false, "is forgotten by Nonces.reset", (node) =>
    Effect.gen(function* () {
      yield* cut(node, send(set, 1n));
      yield* Signer.Nonces.reset(alice.address);
      assert.strictEqual(yield* pays(2n, { ...set, ...more }), 0);
      assert.strictEqual(node.count(HASH), 0);
    }),
  );

  on(false, "and by what is sent at its nonce on purpose", (node) =>
    Effect.gen(function* () {
      yield* cut(node, send(set, 1n));
      yield* go(send(instead(0), 2n));
      assert.strictEqual(yield* pays(3n, set), 1);
      assert.deepStrictEqual(node.paid(), [2n, 3n]);
      assert.strictEqual(node.count(HASH), 0);
    }),
  );

  on(false, "before it is signed leaves nothing to ask about", (node) =>
    Effect.gen(function* () {
      node.state.measuresIn = 5_000;
      yield* cut(node, send(open, 1n));
      node.state.measuresIn = 0;
      assert.strictEqual(yield* pays(2n, set), 0);
      assert.strictEqual(node.count(HASH), 0);
      assert.strictEqual(node.sends.length, 1);
    }),
  );

  on(
    false,
    "and is lost with what it was to replace: a wait that says so has the count read",
    (node) =>
      Effect.gen(function* () {
        const first = yield* go(send(set, 1n));
        yield* cut(node, send(instead(0), 2n), true);
        assert.strictEqual(yield* pays(3n, set), 1);
        node.has.clear();
        yield* Lookout.tell({ hash: first.hashes[0]!, nonce: 0, became: "lost" }, alice.address);
        assert.strictEqual(yield* pays(4n, set), 0);
      }),
  );
});

describe("a raise that is cut, and arrives after what the program sent there next", () => {
  it.effect("a wait for that one goes on, and says which of the two is mined", () => {
    const node = Ledger.make();
    // it does not say that something waits at the nonce
    node.state.counts = false;
    return Effect.gen(function* () {
      const first = yield* go(send(set, 1n));
      node.state.arrivesIn = 3_000;
      const raising = yield* Effect.forkChild(Tx.speedUp(first, { fees: more }));
      yield* TestClock.adjust("1 second");
      yield* Fiber.interrupt(raising);
      node.state.arrivesIn = 0;
      const waiting = yield* Effect.forkChild(go(Tx.cancel(first)).pipe(Effect.flatMap(Tx.wait)));
      yield* TestClock.adjust("1 second");
      assert.strictEqual(node.at(0)?.value, 0n);
      for (let second = 0; second < 200; second++) yield* TestClock.adjust("1 second");
      assert.strictEqual(node.at(0)?.value, 1n);
      assert.isUndefined(waiting.pollUnsafe());
      node.mine();
      const [receipt] = yield* go(Fiber.join(waiting));
      assert.strictEqual(receipt?.transactionHash, node.taken.at(-1)?.hash);
    }).pipe(Effect.provide(Alice), node.provide);
  });
});

describe("a payment that delegates, and is lost above one that was cut", () => {
  for (const counts of [true, false]) {
    const where = `on a node that counts ${counts ? "with" : "without"} its pool`;
    it.effect(`is sent again at its nonce, and the next one has the other, ${where}`, () => {
      const node = Ledger.make();
      node.state.counts = counts;
      return Effect.gen(function* () {
        assert.strictEqual(yield* pays(1n, set), 0);
        node.mine();
        node.state.answersIn = 5_000;
        const cut = yield* Effect.forkChild(send(set, 2n));
        yield* TestClock.adjust("1 second");
        yield* Fiber.interrupt(cut);
        node.state.answersIn = 0;
        const delegates = yield* go(delegating());
        // the node starts again, with neither
        node.forget(0);
        node.forget(0);
        const waiting = yield* Effect.forkChild(Effect.flip(Tx.wait(delegates)));
        for (let block = 0; block < 40 && waiting.pollUnsafe() === undefined; block++) {
          yield* TestClock.adjust("12 seconds");
          node.mine();
        }
        const lost = yield* go(Fiber.join(waiting));
        assert.deepStrictEqual(lost._tag === "TxLost" && lost.reason, {
          _tag: "UnknownTransaction",
          nonce: 2,
        });
        yield* go(delegating({ ...set, ...more, nonce: 2 }));
        assert.strictEqual(yield* pays(3n, set), 1);
        node.mine();
        assert.deepStrictEqual(
          node.chain().map(({ value }) => value),
          [1n, 3n, 100n],
        );
      }).pipe(Effect.provide(Alice), node.provide);
    });
  }
});

describe("a payment that waits at the nonce of an authorization", () => {
  for (const counts of [true, false]) {
    const where = `on a node that counts ${counts ? "with" : "without"} its pool`;
    it.effect(`stays when the one that authorizes is replaced, ${where}`, () => {
      const node = showing(counts);
      return Effect.gen(function* () {
        yield* pays(1n, set);
        yield* pays(2n, set);
        // it takes both nonces, and then the program wants something else at the first one
        yield* go(delegating(instead(0)));
        yield* go(send({ ...set, ...more, nonce: 0 }, 3n));
        assert.strictEqual(yield* pays(4n, set), 2);
        assert.deepStrictEqual(node.paid(), [3n, 2n, 4n]);
      }).pipe(node.provide, Effect.provide(Alice));
    });
  }
});

describe("a send that is cut, and arrives once one that authorizes was accepted at its nonce", () => {
  for (const counts of [true, false]) {
    const where = `on a node that counts ${counts ? "with" : "without"} its pool`;
    it.effect(`takes that nonce alone: the next send has the one after it, ${where}`, () => {
      const node = showing(counts);
      return Effect.gen(function* () {
        yield* cut(node, send({ ...set, nonce: 0 }, 1n), true);
        yield* go(delegating(instead(0)));
        node.has.set(0, node.sends[0]!);
        yield* cut(node, send({ ...set, ...more, nonce: 0 }, 2n), true);
        assert.strictEqual(yield* pays(3n, set), 1);
        assert.deepStrictEqual(node.paid(), [1n, 3n]);
      }).pipe(node.provide, Effect.provide(Alice));
    });
  }
});

describe("a send beside one that is cut, where several go at once", () => {
  const on = (what: string, test: (node: Node) => Effect.Effect<void, any, any>) =>
    it.effect(what, () => {
      const node = showing(false);
      return test(node).pipe(node.provide, Effect.provide(Fast)) as Effect.Effect<void>;
    });

  on("is cut above a nonce that was refused, and the node has it: that one is filled", (node) =>
    Effect.gen(function* () {
      node.state.refuses = (raw) => (valueOf(raw) === 1n ? "transaction underpriced" : undefined);
      node.state.answersIn = 1_000;
      const first = yield* Effect.forkChild(Effect.exit(send(set, 1n)));
      yield* TestClock.adjust("100 millis");
      const second = yield* Effect.forkChild(send(set, 2n));
      yield* TestClock.adjust("400 millis");
      yield* Fiber.interrupt(second);
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(first);
      assert.deepStrictEqual(node.paid(), [0n, 2n]);
    }),
  );

  for (const [what, isLost] of [
    ["and the node has it: nothing takes its place", false],
    ["and never arrived: the next send takes it", true],
  ] as const) {
    on(`is cut at a nonce that is being filled, ${what}`, (node) =>
      Effect.gen(function* () {
        node.state.refuses = (raw) => (valueOf(raw) === 1n ? "transaction underpriced" : undefined);
        node.state.answersIn = 100;
        node.state.measuresIn = 2_000;
        const both = Effect.all([Effect.exit(send(set, 1n)), send(set, 2n)], {
          concurrency: "unbounded",
        });
        const sending = yield* Effect.forkChild(both);
        yield* TestClock.adjust("500 millis");
        // the empty transaction is being measured
        node.state.answersIn = 5_000;
        const third = yield* Effect.forkChild(send(instead(0), 3n));
        yield* TestClock.adjust("500 millis");
        yield* Fiber.interrupt(third);
        if (isLost) node.has.delete(0);
        node.state.answersIn = 0;
        yield* go(Fiber.join(sending));
        assert.deepStrictEqual(node.sends.map(valueOf), [1n, 2n, 3n]);
        yield* pays(4n);
        assert.deepStrictEqual(node.paid(), isLost ? [4n, 2n] : [3n, 2n, 4n]);
      }),
    );
  }

  on("has its pending at once, and the nonce is filled later", (node) =>
    Effect.gen(function* () {
      node.state.answersIn = 1_000;
      const first = yield* Effect.forkChild(send(set, 1n));
      yield* TestClock.adjust("100 millis");
      const second = yield* Effect.forkChild(send(set, 2n));
      yield* TestClock.adjust("400 millis");
      // it never arrives
      yield* Fiber.interrupt(first);
      node.has.delete(0);
      yield* TestClock.adjust("600 millis");
      assert.deepStrictEqual((yield* Fiber.join(second)).nonces, [1]);
      assert.isFalse(node.has.has(0));
      yield* TestClock.adjust("5 seconds");
      assert.deepStrictEqual(node.paid(), [0n, 2n]);
    }),
  );
});

describe("a request that is held, and refused", () => {
  const refusing = (first: RpcError.RpcError, then: string) => {
    const node = pool();
    const answers = [first, RpcError.fromWire({ code: -32000, message: then })];
    node.state.refuses = () => answers.shift();
    return node;
  };

  /** The words of nodes and gateways that may have passed the bytes on. */
  const doubtful = [
    [-32011, "no backend is currently healthy to serve traffic"],
    [-32013, "backend returned an invalid response"],
    [-32000, "chain subscription closed"],
    [-32603, "failed to get receipt"],
    [12, "not on this plan"],
    [-32000, "upstream timeout"],
  ] as const;
  const refused = ["insufficient funds", "nonce too low"];

  for (const [code, message] of doubtful) {
    it.effect(`${message}, then refused: it may have been taken`, () =>
      Effect.forEach(refused, (then) => {
        const node = refusing(RpcError.fromWire({ code, message }), then);
        return Effect.gen(function* () {
          assert.deepStrictEqual((yield* go(held(send()))).nonces, [0]);
          assert.strictEqual(node.count(HASH), 1);
          assert.strictEqual(node.sends.length, 2);
          assert.strictEqual(node.sends[0], node.sends[1]);
        }).pipe(node.provide, Effect.provide(Alice));
      }),
    );
  }

  for (const [code, message] of [
    [-32601, "the method eth_sendRawTransactionSync does not exist"],
    [-32000, "time out too long, timeout: 7000 ms, max: 6000 ms"],
    [-32600, "Invalid Request"],
    [5, "not added"],
  ] as const) {
    it.effect(`${message}, then refused: nothing was sent`, () => {
      const node = refusing(RpcError.fromWire({ code, message }), "insufficient funds");
      return Effect.gen(function* () {
        assert.include((yield* Effect.flip(go(held(send())))).message, "insufficient funds");
        // no answer is in doubt: it is looked for once, as after any refusal
        assert.strictEqual(node.count(HASH), 1);
        assert.deepStrictEqual((yield* go(send())).nonces, [0]);
      }).pipe(node.provide, Effect.provide(Alice));
    });
  }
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

describe("the clock of the machine is set back an hour, once a send was cut", () => {
  /** Runs a test with a clock that goes back when it says so. The time that goes by stays right. */
  const earlier = <A, E, R>(test: (setBack: () => void) => Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      yield* TestClock.adjust("2 hours");
      const clock = yield* Clock.Clock;
      let skew = 0;
      const date = () => clock.currentTimeMillisUnsafe() + skew;
      const wall: Clock.Clock = Object.create(clock, {
        currentTimeMillisUnsafe: { value: date },
        currentTimeMillis: { value: Effect.sync(date) },
      });
      const setBack = () => {
        skew = -3_600_000;
      };
      return yield* Effect.provideService(test(setBack), Clock.Clock, wall);
    });

  it.effect(
    "the next payment leaves after three seconds, and what the node forgets goes again",
    () => {
      const node = showing(true);
      return earlier((setBack) =>
        Effect.gen(function* () {
          yield* cut(node, send(set, 1n), true);
          setBack();
          assert.strictEqual(
            yield* Effect.map(go(send(set, 2n), 4), ({ nonces }) => nonces?.[0]),
            0,
          );
          yield* node.forget(0);
          assert.strictEqual(yield* pays(3n), 1);
          assert.deepStrictEqual(node.paid(), [2n, 3n]);
        }),
      ).pipe(node.provide, Effect.provide(Alice));
    },
  );
});
