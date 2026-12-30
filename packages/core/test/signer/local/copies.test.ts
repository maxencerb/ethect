/**
 * A platform that sends a request again by itself: Chromium does it, a POST too, when a connection
 * closes before the headers of the answer. The program hears of the second copy alone, and nobody
 * tells it that there was a first one.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { TestClock } from "effect/testing";
import { RpcError, Signer, Transport, Tx } from "../../../src/index.ts";
import { refusal } from "../../harness/mockPool.ts";
import { Alice, alice, bob, keyOf, pay } from "./kit.ts";
import * as Ledger from "./ledger.ts";
import { set } from "./pool.ts";

const HASH = "eth_getTransactionByHash";

/** A node of a test, and what the platform before it does to what is sent. */
const platform = (
  /** What becomes of what is sent, by its place: heard as it is, unless it says something. */
  heard: (
    index: number,
    node: ReturnType<typeof Ledger.make>,
  ) => Effect.Effect<Transport.Error | undefined>,
) => {
  const node = Ledger.make();
  const asked: Array<string> = [];
  /** What a request is answered with, whatever the node says. */
  const says = new Map<string, Effect.Effect<unknown, Transport.Error>>();
  let sends = 0;
  const between = Layer.effect(Transport.Transport)(
    Transport.Transport.useSync((inner) =>
      Transport.Transport.of({
        request: (method, params) =>
          Effect.gen(function* () {
            asked.push(method);
            const said = says.get(method);
            if (said !== undefined) return yield* said;
            // a machine that is behind heard of nothing that waits either
            node.state.counts = node.state.late === 0;
            if (method === HASH && node.state.late > 0) return null;
            const answer = yield* Effect.exit(inner.request(method, params));
            if (method !== "eth_sendRawTransaction") return yield* answer;
            const second = yield* heard(sends++, node);
            return yield* second === undefined ? answer : Effect.fail(second);
          }),
      }),
    ),
  );
  return {
    node,
    asked,
    says,
    /** What bob was paid, in blocks and waiting for one. */
    paid: () => [...node.chain(), ...node.taken.filter(({ nonce }) => node.at(nonce))],
    provide: <A, E, R>(effect: Effect.Effect<A, E, R | Transport.Transport | Signer.Sender>) =>
      effect.pipe(Effect.provide(Alice), Effect.provide(between), node.provide),
  };
};

/**
 * The first copy is mined and its answer is lost. The node that takes the second one says `words` of
 * it. The one that is asked for the transaction knows of the block `lateBy` milliseconds later.
 */
const copied = (words: string, lateBy: number) =>
  platform((index, node) =>
    Effect.gen(function* () {
      if (index > 0) return undefined;
      node.mine();
      node.state.late = 1;
      const catchesUp = Effect.sync(() => void (node.state.late = 0));
      if (Number.isFinite(lateBy)) yield* Effect.forkDetach(Effect.delay(catchesUp, lateBy));
      return refusal(words);
    }),
  );

/** Another program of the account uses the nonce, in a block, just before this one arrives. */
const beaten = (lateBy = 0, as: Partial<Ledger.Entry> = {}) =>
  platform((index, node) =>
    Effect.gen(function* () {
      if (index > 0) return undefined;
      node.forget(0);
      node.elsewhere(500n);
      Object.assign(node.chain()[0]!, as);
      if (lateBy > 0) {
        node.state.late = 1;
        const catchesUp = Effect.sync(() => void (node.state.late = 0));
        yield* Effect.forkDetach(Effect.delay(catchesUp, lateBy));
      }
      return refusal("nonce too low: next nonce 1, tx nonce 0");
    }),
  );

const submit = (fields: Tx.Fields = set, value = 7n) =>
  Effect.map(Tx.submit(pay(bob.address, value), { fields }), (pending) => {
    assert(pending._tag === "Transactions");
    return pending;
  });

const values = (entries: ReadonlyArray<Ledger.Entry>) => entries.map(({ value }) => value);

describe("a payment that arrives twice, the first one unheard", () => {
  for (const [late, millis] of [
    ["is up to date", 0],
    ["is 1 second behind", 1_000],
    ["is 5 seconds behind", 5_000],
    ["never catches up", Number.POSITIVE_INFINITY],
  ] as const) {
    it.effect(`"nonce too low", and a node that ${late}: paid once`, () => {
      const page = copied("nonce too low: next nonce 1, tx nonce 0", millis);
      return Effect.gen(function* () {
        const sending = yield* Effect.forkChild(submit());
        yield* TestClock.adjust("10 seconds");
        const pending = yield* Fiber.join(sending);
        assert.deepStrictEqual(pending.nonces, [0]);
        assert.deepStrictEqual(pending.hashes, [page.node.chain()[0]!.hash]);
        assert.deepStrictEqual(values(page.node.sent), [7n]);
        // the next one is another payment, at the next nonce
        const next = yield* Effect.forkChild(submit(set, 8n));
        yield* TestClock.adjust("20 seconds");
        assert.deepStrictEqual((yield* Fiber.join(next)).nonces, [1]);
        page.node.mine();
        assert.deepStrictEqual(values(page.node.chain()), [7n, 8n]);
      }).pipe(page.provide);
    });
  }

  it.effect("the wait says that it is the one that was mined", () => {
    const page = copied("nonce too low", 5_000);
    return Effect.gen(function* () {
      const sending = yield* Effect.forkChild(Tx.send(pay(bob.address, 7n), { fields: set }));
      for (let block = 0; block < 10; block++) {
        yield* TestClock.adjust("2 seconds");
        page.node.mine();
      }
      const receipt = yield* Fiber.join(sending);
      assert.strictEqual(receipt.transactionHash, page.node.chain()[0]!.hash);
      assert.deepStrictEqual(values(page.node.chain()), [7n]);
    }).pipe(page.provide);
  });

  it.effect("the first of two: the second does not go, and what is there is said", () => {
    const page = copied("nonce too low", Number.POSITIVE_INFINITY);
    return Effect.gen(function* () {
      const both = Tx.submit([pay(bob.address, 7n), pay(bob.address, 8n)], { fields: set });
      const sending = yield* Effect.forkChild(Effect.flip(both));
      yield* TestClock.adjust("10 seconds");
      const partial = yield* Fiber.join(sending);
      assert(partial._tag === "TxPartial" && partial.sent._tag === "Transactions");
      assert.deepStrictEqual(partial.sent.hashes, [page.node.chain()[0]!.hash]);
      assert.strictEqual(partial.failedAt, 1);
      assert.deepStrictEqual(values(page.node.sent), [7n]);
    }).pipe(page.provide);
  });

  it.effect("its raise: a wait has the hashes of both", () => {
    const page = platform((index, node) =>
      Effect.sync(() => {
        if (index !== 1) return undefined;
        node.mine();
        node.state.late = 1;
        return refusal("nonce too low");
      }),
    );
    return Effect.gen(function* () {
      const first = yield* submit();
      const raising = yield* Effect.forkChild(Tx.speedUp(first));
      yield* TestClock.adjust("10 seconds");
      const raised = yield* Fiber.join(raising);
      assert.deepStrictEqual(raised.hashes, [page.node.chain()[0]!.hash]);
      assert.deepStrictEqual(raised.others, [first.hashes]);
    }).pipe(page.provide);
  });

  /** What a node may say of a second copy, that is not "nonce too low" in words that are known. */
  for (const [words, isLate] of [
    // it looks at the balance before the nonce, and the first copy took all there was
    ["insufficient funds for gas * price + value", false],
    // the base fee went up with the block that has the first copy
    ["max fee per gas less than block base fee", false],
    ["a sentence nobody knows", false],
    ["invalid nonce; got 0, expected 1", false],
    ["invalid nonce; got 0, expected 1", true],
    ["account sequence mismatch, expected 1, got 0", true],
    ["tx already in block", true],
  ] as const) {
    it.effect(`"${words}", ${isLate ? "and a late node" : "and the node has it"}: its hash`, () => {
      const page = platform((_index, node) =>
        Effect.sync(() => {
          if (node.chain().length === 0) node.mine();
          node.state.late = isLate ? 1 : 0;
          return refusal(words);
        }),
      );
      return Effect.gen(function* () {
        const sending = yield* Effect.forkChild(submit());
        yield* TestClock.adjust("10 seconds");
        const { hashes } = yield* Fiber.join(sending);
        assert.deepStrictEqual(hashes, [page.node.chain()[0]!.hash]);
        assert.deepStrictEqual(values(page.node.chain()), [7n]);
      }).pipe(page.provide);
    });
  }

  it.effect("a block has it, and the node does not find it by its hash: its hash", () => {
    const page = platform((_index, node) =>
      Effect.sync(() => {
        node.mine();
        return refusal("nonce too low");
      }),
    );
    // the machine that is asked for a hash is another one
    page.says.set(HASH, Effect.succeed(null));
    return Effect.gen(function* () {
      const { hashes, nonces } = yield* submit();
      assert.deepStrictEqual(hashes, [page.node.chain()[0]!.hash]);
      assert.deepStrictEqual(nonces, [0]);
      assert.lengthOf(page.node.sent, 1);
    }).pipe(page.provide);
  });

  it.effect("a machine without EIP-7702 is asked last, and the nonce is used: its hash", () => {
    const page = platform((_index, node) =>
      Effect.sync(() => {
        node.mine();
        return refusal("transaction type not supported");
      }),
    );
    page.says.set(HASH, Effect.succeed(null));
    page.says.set("eth_getBlockByNumber", Effect.succeed(null));
    return Effect.gen(function* () {
      const sending = yield* Effect.forkChild(submit());
      yield* TestClock.adjust("10 seconds");
      const { hashes } = yield* Fiber.join(sending);
      assert.deepStrictEqual(hashes, [page.node.chain()[0]!.hash]);
    }).pipe(page.provide);
  });

  for (const [what, block] of [
    ["no block says who used it", Effect.succeed(null)],
    ["its blocks cannot be read", Effect.fail(refusal("header not found"))],
  ] as const) {
    it.effect(`the count is past it, and ${what}: its hash, whatever the refusal`, () => {
      const page = platform((_index, node) =>
        Effect.sync(() => {
          node.mine();
          return refusal("insufficient funds");
        }),
      );
      page.says.set(HASH, Effect.succeed(null));
      page.says.set("eth_getBlockByNumber", block);
      return Effect.gen(function* () {
        const sending = yield* Effect.forkChild(submit());
        yield* TestClock.adjust("10 seconds");
        const { hashes } = yield* Fiber.join(sending);
        assert.deepStrictEqual(hashes, [page.node.chain()[0]!.hash]);
      }).pipe(page.provide);
    });
  }
});

describe("a nonce that another program used", () => {
  it.effect("is proved by the block that has it: signed again at the next one, at once", () => {
    const page = beaten();
    return Effect.gen(function* () {
      const { nonces } = yield* submit();
      assert.deepStrictEqual(nonces, [1]);
      page.node.mine();
      assert.deepStrictEqual(values(page.node.chain()), [500n, 7n]);
      // no time passes: from the first refusal to the second signature, what it costs is this
      const [first, second] = page.asked.flatMap((method, at) =>
        method === "eth_sendRawTransaction" ? [at] : [],
      );
      assert.deepStrictEqual(page.asked.slice(first! + 1, second), [
        HASH,
        "eth_getTransactionCount",
        "eth_getBlockByNumber",
        "eth_getTransactionBySenderAndNonce",
        // the block that took it, as a wait looks for it
        ...Array.from({ length: 4 }, () => "eth_getTransactionCount"),
        "eth_getBlockByNumber",
        // the next nonce
        "eth_getTransactionCount",
      ]);
    }).pipe(page.provide);
  });

  it.effect("twice in a row: the count is read again, one more try, and no more", () => {
    const page = platform((_index, node) =>
      Effect.sync(() => {
        node.forget(0);
        node.elsewhere(500n);
        return refusal("nonce too low");
      }),
    );
    return Effect.gen(function* () {
      const error = yield* Effect.flip(submit());
      assert.strictEqual(error._tag, "RpcError");
      assert.deepStrictEqual(
        page.node.sent.map(({ nonce }) => nonce),
        [0, 1],
      );
    }).pipe(page.provide);
  });

  it.effect("the same with a node that is late: once it has the block", () => {
    const page = beaten(1_000);
    return Effect.gen(function* () {
      const sending = yield* Effect.forkChild(submit());
      yield* TestClock.adjust("900 millis");
      assert.lengthOf(page.node.sent, 1);
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual((yield* Fiber.join(sending)).nonces, [1]);
      page.node.mine();
      assert.deepStrictEqual(values(page.node.chain()), [500n, 7n]);
    }).pipe(page.provide);
  });

  it.effect("the same where a strategy of the program gave the nonce", () => {
    const page = beaten();
    const given: Array<number> = [];
    let next = 0;
    const nonces: Signer.Nonces = {
      use: (_account, _chainId, _count, send) => {
        const once = Effect.suspend(() => {
          given.push(next);
          return send(next++);
        });
        return Effect.catch(once, () => once);
      },
    };
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* submit()).nonces, [1]);
      assert.deepStrictEqual(given, [0, 1]);
      page.node.mine();
      assert.deepStrictEqual(values(page.node.chain()), [500n, 7n]);
    }).pipe(Effect.provide(Signer.privateKey(keyOf(alice), { nonces })), page.provide);
  });

  it.effect("the same with a node that counts before it has the block", () => {
    const page = beaten();
    page.says.set("eth_getBlockByNumber", Effect.succeed(null));
    return Effect.gen(function* () {
      const sending = yield* Effect.forkChild(submit());
      yield* TestClock.adjust("500 millis");
      page.says.clear();
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual((yield* Fiber.join(sending)).nonces, [1]);
      page.node.mine();
      assert.deepStrictEqual(values(page.node.chain()), [500n, 7n]);
    }).pipe(page.provide);
  });

  it.effect("no block can be read: its hash, and the wait says what became of it", () => {
    const page = beaten();
    page.says.set(
      "eth_getBlockByNumber",
      Effect.fail(RpcError.fromWire({ code: -32000, message: "header not found" })),
    );
    return Effect.gen(function* () {
      const sending = yield* Effect.forkChild(submit());
      yield* TestClock.adjust("10 seconds");
      const pending = yield* Fiber.join(sending);
      assert.deepStrictEqual(pending.nonces, [0]);
      page.says.clear();
      const waiting = yield* Effect.forkChild(Effect.flip(Tx.wait(pending)));
      for (let block = 0; block < 20; block++) {
        yield* TestClock.adjust("2 seconds");
        page.node.mine();
      }
      const error = yield* Fiber.join(waiting);
      assert(error._tag === "TxDropped");
      assert.strictEqual(error.replacedBy, page.node.chain()[0]!.hash);
      assert.deepStrictEqual(values(page.node.chain()), [500n]);
    }).pipe(page.provide);
  });

  it.effect("one of a type that nobody knows proves nothing: it may count its nonces apart", () => {
    // as geth writes one whose fields it does not show
    const page = beaten(0, { wire: { type: "0x76" }, to: null as never });
    return Effect.gen(function* () {
      const sending = yield* Effect.forkChild(submit());
      yield* TestClock.adjust("10 seconds");
      assert.deepStrictEqual((yield* Fiber.join(sending)).nonces, [0]);
      assert.lengthOf(page.node.sent, 1);
    }).pipe(page.provide);
  });
});

describe("a refusal of a payment that was sent once", () => {
  for (const [words, reason] of [
    ["insufficient funds for gas * price + value", "InsufficientFunds"],
    ["max fee per gas less than block base fee", "FeeTooLow"],
  ] as const) {
    it.effect(`${words}: at once, for two questions`, () => {
      const page = platform((_index, node) =>
        Effect.sync(() => {
          node.forget(0);
          return refusal(words);
        }),
      );
      return Effect.gen(function* () {
        const error = yield* Effect.flip(submit({ ...set, nonce: 0 }));
        assert(error._tag === "SignerError");
        assert.strictEqual(error.reason._tag, reason);
        assert.strictEqual(page.asked.filter((method) => method === HASH).length, 1);
      }).pipe(page.provide);
    });
  }
});
