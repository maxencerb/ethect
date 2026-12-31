import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Option, type Scope } from "effect";
import { TestClock } from "effect/testing";
import { keccak256 } from "viem";
import { type Hash, RpcError, Signer, Transport, Tx } from "../../src/index.ts";
import * as MockPool from "../harness/mockPool.ts";
import { Alice, alice, bob, pay } from "../signer/local/kit.ts";

// When a wait ends because nobody has the transaction any more, and who keeps it going: the node,
// the signer that sent it, or a broadcast of the program that took it.

const fields = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };

type Node = ReturnType<typeof MockPool.make>;

const on = <A, E>(
  test: (node: Node) => Effect.Effect<A, E, Signer.Sender | Transport.Transport | Scope.Scope>,
): Effect.Effect<A, E | Signer.Error, Scope.Scope> =>
  Effect.suspend(() => {
    const node = MockPool.make();
    return test(node).pipe(Effect.provide(Alice), node.provide);
  });

const submit = (value = 1n, more: Tx.Fields = {}) =>
  Effect.map(
    Tx.submit(pay(bob.address, value), { fields: { ...fields, ...more } }),
    (pending) => pending as Tx.Transactions,
  );

/** How a wait ends, and after how many blocks of ten seconds. Not at all: `undefined`. */
const ended = <A, E, R>(node: Node, wait: Effect.Effect<A, E, R>, blocks = 60) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.exit(wait));
    let after = 0;
    for (; after < blocks && fiber.pollUnsafe() === undefined; after++) yield* node.until(fiber, 1);
    if (fiber.pollUnsafe() === undefined) {
      yield* Fiber.interrupt(fiber);
      return undefined;
    }
    return { exit: yield* Fiber.join(fiber), after };
  });

/** The loss a wait ends in, about two minutes after it began. */
const lost = <A, E, R>(node: Node, wait: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const end = yield* ended(node, wait);
    assert(end !== undefined && Exit.isFailure(end.exit), "it goes on, or gives a receipt");
    assert.isAtLeast(end.after, 12);
    assert.isAtMost(end.after, 18);
    const error = yield* Effect.flip(end.exit);
    assert.instanceOf(error, Tx.Lost);
    assert.strictEqual(error.reason._tag, "UnknownTransaction");
    return error;
  });

/** The reason of a loss at a nonce. */
const at = (nonce: number) => ({ _tag: "UnknownTransaction", nonce }) as const;

/** On the same node, by another transport object: the signer that sent is not known there. */
const elsewhere = Effect.updateService(Transport.Transport, (transport) => ({ ...transport }));

/** A relay: what it was given, and whether it answers. */
const relay = (answers = true) => {
  const taken: Array<Hash.Hash> = [];
  const through = Tx.Broadcast.of({
    send: (raw) =>
      Effect.suspend(() => {
        taken.push(keccak256(raw));
        return answers ? Effect.succeed(keccak256(raw)) : Effect.fail(MockPool.unreachable);
      }),
  });
  return { taken, provide: Effect.provideService(Tx.Broadcast, through) };
};

describe("nobody has it: the wait ends in two minutes", { concurrent: true }, () => {
  it.effect("the second wait after a loss, as the first", () =>
    on((node) =>
      Effect.gen(function* () {
        const pending = yield* submit();
        node.forget();
        node.state.always = "insufficient funds for gas * price + value";
        const first = yield* lost(node, Tx.wait(pending));
        assert.instanceOf(first.cause, RpcError.RpcError);
        // the signer let go of it: nobody says why any more
        const second = yield* lost(node, Tx.wait(first.pending as Tx.Transactions));
        assert.isUndefined(second.cause);
        assert.deepStrictEqual([first.reason, second.reason], [at(0), at(0)]);
        assert.include(second.message, "fields: { nonce: 0 }");
      }),
    ),
  );

  it.effect("after a reload, and on another transport: the pending says the nonce", () =>
    on((node) =>
      Effect.gen(function* () {
        const pending = yield* submit(1n, { nonce: 3 });
        node.forget();
        const error = yield* lost(node, Tx.wait(pending).pipe(elsewhere));
        assert.deepStrictEqual([error.transaction, error.reason], [pending.hashes[0], at(3)]);
        assert.deepStrictEqual(error.pending, pending);
      }),
    ),
  );

  it.effect("the second of a list, after a reload: its own nonce, and not the first one's", () =>
    on((node) =>
      Effect.gen(function* () {
        const calls = [pay(bob.address, 1n), pay(bob.address, 2n)];
        const pending = (yield* Tx.submit(calls, {
          fields: [
            { ...fields, nonce: 0 },
            { ...fields, nonce: 1 },
          ],
        })) as Tx.Transactions;
        node.forget();
        // the first one is there again, and is mined
        node.include(pending.hashes[0]!);
        const error = yield* lost(node, Tx.wait(pending).pipe(elsewhere));
        assert.deepStrictEqual([error.transaction, error.reason], [pending.hashes[1], at(1)]);
        assert.strictEqual(error.receipts.length, 1);
      }),
    ),
  );

  it.effect("it went to a relay that never answered: its nonce is the next one", () =>
    on((node) =>
      Effect.gen(function* () {
        const silent = relay(false);
        const sending = yield* Effect.forkChild(submit().pipe(silent.provide));
        yield* node.until(sending);
        const pending = yield* Fiber.join(sending);
        const error = yield* lost(node, Tx.wait(pending));
        assert.deepStrictEqual(error.reason, at(0));
        assert.deepStrictEqual((yield* submit()).nonces, [0]);
      }),
    ),
  );

  it.effect("a program sent it itself, at a nonce it took", () =>
    on((node) =>
      Effect.gen(function* () {
        // the signer is known on this transport
        yield* submit();
        const hash = `0x${"ab".repeat(32)}` as const;
        yield* Signer.Nonces.serial.use(alice.address, 31337, 1, () => Effect.succeed(hash));
        const pending = { hashes: [hash], nonces: [1], from: alice.address, chainId: 31337 };
        yield* lost(node, Tx.wait({ _tag: "Transactions", ...pending }));
      }),
    ),
  );
});

describe("somebody vouches for it: the wait goes on", { concurrent: true }, () => {
  /** Ten minutes and more, and it is not over. Then it is mined, and gives its receipt. */
  const goesOn = <A, E, R>(node: Node, pending: Tx.Transactions, wait: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(wait);
      yield* node.until(fiber, 66);
      assert.isUndefined(fiber.pollUnsafe(), "it is over");
      const looks = node.count("eth_getTransactionByHash");
      node.include(pending.hashes[0]!);
      yield* node.until(fiber, 2);
      assert.isDefined(fiber.pollUnsafe(), "it is not over");
      yield* Fiber.join(fiber);
      return looks;
    });

  it.effect("the node has it: it is asked for it every two minutes", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.stuck = true;
        const pending = yield* submit();
        const looks = yield* goesOn(node, pending, Tx.wait(pending).pipe(elsewhere));
        assert.strictEqual(looks, 6);
      }),
    ),
  );

  for (const hides of ["hashes", "all"] as const) {
    it.effect(`the signer has just seen the node take it, which hides ${hides}`, () =>
      on((node) =>
        Effect.gen(function* () {
          node.state.stuck = true;
          node.state.hides = hides;
          const pending = yield* submit();
          yield* goesOn(node, pending, Tx.wait(pending));
          assert.strictEqual(new Set(node.sends).size, 1);
        }),
      ),
    );
  }

  it.effect("until the node refuses it", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.stuck = true;
        node.state.hides = "all";
        const pending = yield* submit();
        assert.isUndefined(yield* ended(node, Tx.wait(pending)));
        node.state.always = "transaction underpriced";
        const error = yield* lost(node, Tx.wait(pending));
        assert.include(error.message, "refuses it: transaction underpriced");
      }),
    ),
  );

  it.effect("a broadcast of the program took it: no end, and the node is not asked for it", () =>
    on((node) =>
      Effect.gen(function* () {
        const { provide, taken } = relay();
        const pending = yield* submit().pipe(provide);
        assert.strictEqual(yield* goesOn(node, pending, Tx.wait(pending)), 0);
        assert.deepStrictEqual(taken, pending.hashes);
        assert.deepStrictEqual(node.sends, []);
      }),
    ),
  );

  it.effect("the same for its hash alone", () =>
    on((node) =>
      Effect.gen(function* () {
        const pending = yield* submit().pipe(relay().provide);
        yield* goesOn(node, pending, Tx.wait(pending.hashes[0]!));
      }),
    ),
  );

  it.effect("another one of the signer waits at its nonce: that one says what became of it", () =>
    on((node) =>
      Effect.gen(function* () {
        const { provide } = relay();
        const first = yield* submit().pipe(provide);
        yield* submit(1n, { nonce: 0, maxFeePerGas: 3n * fields.maxFeePerGas }).pipe(provide);
        assert.isUndefined(yield* ended(node, Tx.wait(first)));
      }),
    ),
  );
});

describe("a node that refused, and then says nothing", { concurrent: true }, () => {
  it.effect("the refusal is forgotten: it is not why the transaction is lost", () =>
    on((node) =>
      Effect.gen(function* () {
        const pending = yield* submit();
        node.forget();
        yield* TestClock.adjust("20 seconds");
        node.state.fates = ["transaction underpriced"];
        node.state.always = "never";
        const error = yield* lost(node, Tx.wait(pending));
        assert.isUndefined(error.cause);
      }),
    ),
  );
});

describe("a key that never waits, behind one the node refuses", { concurrent: true }, () => {
  it.effect("the failure says how to give it up, and that works", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.fates = ["never"];
        node.state.always = "insufficient funds for gas * price + value.";
        const first = yield* Effect.forkChild(submit());
        yield* node.until(first);
        const refused = yield* Effect.flip(submit(5n));
        assert.isTrue(
          refused.message.endsWith(
            "insufficient funds for gas * price + value. Send something else with fields: { nonce: 0 } to give it up",
          ),
          refused.message,
        );
        node.state.always = undefined;
        yield* submit(0n, { nonce: 0 });
        assert.deepStrictEqual((yield* submit()).nonces, [1]);
      }),
    ),
  );
});

/** A node that answers with what it has of another transaction than the one it is asked for. */
const about = (other: Hash.Hash, ...methods: ReadonlyArray<string>) =>
  Effect.updateService(Transport.Transport, ({ request }) =>
    Transport.Transport.of({
      request: (method, params) =>
        methods.includes(method) ? request(method, [other]) : request(method, params),
    }),
  );

describe("an answer about another transaction is none", { concurrent: true }, () => {
  /** Two of the signer: the first is in a block, and the second in none. */
  const two = (node: Node) =>
    Effect.gen(function* () {
      const mined = yield* submit(1n);
      node.mine();
      const pending = yield* submit(2n);
      node.state.stuck = true;
      return [mined.hashes[0]!, pending.hashes[0]!] as const;
    });

  it.effect("its receipt: the wait goes on until it has its own", () =>
    on((node) =>
      Effect.gen(function* () {
        const [other, hash] = yield* two(node);
        const deceived = about(other, "eth_getTransactionReceipt");
        assert.isTrue(Option.isNone(yield* Tx.receipt(hash).pipe(deceived)));
        assert.isUndefined(yield* ended(node, Tx.wait(hash).pipe(deceived), 20));
        node.include(hash);
        const receipt = yield* Tx.wait(hash);
        assert.strictEqual(receipt.transactionHash, hash);
      }),
    ),
  );

  it.effect("what it sent, and at which nonce: it is not lost for it, and not replaced", () =>
    on((node) =>
      Effect.gen(function* () {
        const [other, hash] = yield* two(node);
        const deceived = about(other, "eth_getTransactionReceipt", "eth_getTransactionByHash");
        assert.isUndefined(yield* ended(node, Tx.wait(hash).pipe(deceived), 30));
      }),
    ),
  );

  it.effect("a hash that is not in lowercase is the same one", () =>
    on((node) =>
      Effect.gen(function* () {
        const [other] = yield* two(node);
        const upper = `0x${other.slice(2).toUpperCase()}` as const;
        const receipt = yield* Tx.wait(upper).pipe(about(other, "eth_getTransactionReceipt"));
        assert.strictEqual(receipt.transactionHash, other);
      }),
    ),
  );
});
