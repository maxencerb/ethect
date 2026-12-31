import { assert, describe, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";
import { keccak256, parseTransaction } from "viem";
import { type Hex, Signer, Transport, Tx } from "../../src/index.ts";
import * as Lookout from "../../src/internal/lookout.ts";
import { TestSigner } from "../../src/testing.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { isNight } from "../harness/night.ts";
import * as Ledger from "../signer/local/ledger.ts";
import { type Market, twice } from "../../src/signer/local/fees.ts";
import { higher, lowest, raise } from "../../src/tx/replace/raise.ts";
import { Alice, alice, ANVIL, bob, keyOf, pay, sent } from "../signer/local/kit.ts";
import { open, pool, send, set, valueOf } from "../signer/local/pool.ts";
import { onChain, scripted } from "./kit.ts";

/** Fees high enough that nothing is asked of the node. */
const fees = { maxFeePerGas: 10n ** 12n, maxPriorityFeePerGas: 10n ** 11n };

const underpriced = "replacement transaction underpriced";

const isEmpty = (raw: Hex.Hex) => {
  const { to, value = 0n, data = "0x" } = parseTransaction(raw);
  return to?.toLowerCase() === alice.address && value === 0n && data === "0x";
};

/** The look a wait has done at each head, ten seconds after the last one. */
const looks = Effect.gen(function* () {
  yield* TestClock.adjust("10 seconds");
  yield* Lookout.look(alice.address);
  yield* TestClock.adjust("5 seconds");
});

/** Runs an effect on a scripted node, with alice's key. */
const on = <A, E>(
  body: (node: ReturnType<typeof pool>) => Effect.Effect<A, E, any>,
): Effect.Effect<A, E> => {
  const node = pool();
  return body(node).pipe(Effect.provide(Alice), node.provide) as Effect.Effect<A, E>;
};

/** On the same node, from another program, or this one after a reload: its signer knows nothing. */
const elsewhere = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.updateService(effect, Transport.Transport, (transport) => ({ ...transport }));

describe("Tx.cancel: the payment never goes out again", { concurrent: true }, () => {
  it.effect("the node forgets the cancellation: the next send sends that one again", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        yield* Tx.cancel(first, { fees });
        assert.isTrue(isEmpty(node.has.get(0)!));
        yield* node.forget(0);
        yield* TestClock.adjust("10 seconds");
        yield* Effect.andThen(send(set, 1n), TestClock.adjust("5 seconds"));
        assert.isTrue(isEmpty(node.has.get(0)!));
        assert.strictEqual(node.sends.filter((raw) => valueOf(raw) === 7n).length, 1);
      }),
    ),
  );

  it.effect("mined, and taken back by a reorg: the cancellation goes again", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        const { others } = yield* Tx.cancel(first, { fees });
        const [[by]] = others as [[Hex.Hex]];
        // what a wait tells the signer at its end
        const over = { hash: first.hashes[0]!, nonce: 0, became: "outrun", by } as const;
        yield* Lookout.tell(over, alice.address);
        yield* node.forget(0);
        yield* looks;
        assert.isTrue(isEmpty(node.has.get(0)!));
      }),
    ),
  );

  it.effect("refused: the payment is kept as it was", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        node.state.refuses = (raw) => (isEmpty(raw) ? underpriced : undefined);
        const error = yield* Effect.flip(Tx.cancel(first, { fees }));
        assert(error._tag === "SignerError");
        assert.strictEqual(error.reason._tag, "ReplacementUnderpriced");
        yield* node.forget(0);
        yield* looks;
        assert.strictEqual(valueOf(node.has.get(0)!), 7n);
      }),
    ),
  );

  it.effect.each(["the cancellation", "the raise"] as const)(
    "both buttons at once, %s first: it is cancelled",
    (which) =>
      on((node) =>
        Effect.gen(function* () {
          const first = yield* send(set, 7n);
          node.state.answersIn = 100;
          const cancel = Tx.cancel(first, { fees });
          const speedUp = Tx.speedUp(first, { fees: { ...fees, maxFeePerGas: 2n * 10n ** 12n } });
          const isFirst = which === "the cancellation";
          const both = yield* Effect.forkChild(
            Effect.all(isFirst ? [cancel, speedUp] : [speedUp, cancel], {
              concurrency: "unbounded",
            }),
          );
          yield* TestClock.adjust("1 second");
          yield* Fiber.join(both);
          assert.isTrue(isEmpty(node.sends.at(-1)!));
          // after the cancellation, the raise is not even signed
          assert.strictEqual(node.sends.length, isFirst ? 2 : 3);
          assert.isTrue(isEmpty(node.has.get(0)!));
        }),
      ),
  );
});

describe("Tx.speedUp and Tx.cancel: an answer that is lost", { concurrent: true }, () => {
  it.effect.each([
    ["speedUp", Tx.speedUp],
    ["cancel", Tx.cancel],
  ] as const)("%s: no failure, and the pending has both hashes", ([name, how]) =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        const [paid] = first.hashes;
        node.state.silent = true;
        const replacing = yield* Effect.forkChild(how(first, { fees }));
        yield* TestClock.adjust("3 minutes");
        const next = yield* Fiber.join(replacing);
        const hash = keccak256(node.sends.at(-1)!);
        assert.notStrictEqual(hash, paid);
        const [last, other] = name === "speedUp" ? [hash, paid] : [paid, hash];
        assert.deepStrictEqual(next.hashes, [last!]);
        assert.deepStrictEqual(next.others, [[other!]]);
        // the node is back, with nothing: what goes again is what was sent last
        node.state.silent = false;
        yield* node.forget(0);
        yield* looks;
        assert.strictEqual(keccak256(node.has.get(0)!), hash);
      }),
    ),
  );
});

describe("Tx.speedUp: a payment that is over", { concurrent: true }, () => {
  it.effect("lost, and another payment has its nonce: that one is left alone", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        yield* node.forget(0);
        const [hash] = first.hashes;
        yield* Lookout.tell({ hash: hash!, nonce: 0, became: "lost" }, alice.address);
        const second = yield* send(set, 3n);
        assert.deepStrictEqual(second.nonces, [0]);
        assert.strictEqual(yield* Tx.speedUp(first, { fees }), first);
        assert.strictEqual(yield* Tx.cancel(first, { fees }), first);
        assert.deepStrictEqual(node.paid(), [3n]);
        assert.strictEqual(node.sends.length, 2);
      }),
    ),
  );

  it.effect("lost, and nothing has its nonce: it goes there, and no other send does", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        yield* node.forget(0);
        yield* Lookout.tell({ hash: first.hashes[0]!, nonce: 0, became: "lost" }, alice.address);
        node.state.answersIn = 100;
        const both = yield* Effect.forkChild(
          Effect.all([Tx.speedUp(first, { fees }), send(set, 3n)], { concurrency: "unbounded" }),
        );
        yield* TestClock.adjust("5 seconds");
        const [raised, other] = yield* Fiber.join(both);
        assert.deepStrictEqual([raised.nonces, other.nonces], [[0], [1]]);
        assert.deepStrictEqual(node.paid(), [7n, 3n]);
      }),
    ),
  );

  it.effect("lost, and refused there: the nonce is the next send's", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        yield* node.forget(0);
        yield* Lookout.tell({ hash: first.hashes[0]!, nonce: 0, became: "lost" }, alice.address);
        node.state.refuses = (raw) => (valueOf(raw) === 7n ? "transaction underpriced" : undefined);
        yield* Effect.flip(Tx.speedUp(first, { fees }));
        assert.deepStrictEqual((yield* send(set, 3n)).nonces, [0]);
        assert.deepStrictEqual(node.paid(), [3n]);
      }),
    ),
  );

  it.effect("the nonce is used: nothing is sent, whatever the words of the node", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        node.use(0, first.hashes[0]);
        for (const words of ["nonce too low: next nonce 1, tx nonce 0", "OldNonce"]) {
          node.state.refuses = () => words;
          for (const replace of [Tx.speedUp, Tx.cancel]) {
            assert.strictEqual(yield* replace(first, { fees }), first);
          }
        }
      }),
    ),
  );

  it.effect.each(["mined", "outrun"] as const)(
    "%s, says a wait, then a reorg: nothing is sent in its place",
    (became) =>
      on((node) =>
        Effect.gen(function* () {
          const first = yield* send(set, 7n);
          yield* Lookout.tell({ hash: first.hashes[0]!, nonce: 0, became }, alice.address);
          // one that reverted is over: the program signs it again, then the chain goes back
          assert.deepStrictEqual((yield* send(set, 7n)).nonces, [1]);
          yield* node.forget(0);
          assert.strictEqual(yield* Tx.speedUp(first, { fees }), first);
          assert.strictEqual(yield* Tx.cancel(first, { fees }), first);
          assert.strictEqual(node.sends.length, 2);
        }),
      ),
  );
});

describe("a nonce has one send at a time", { concurrent: true }, () => {
  /** A payment of 7 at nonce 0 that a wait said is lost, which the node has forgotten. */
  const lost = Effect.fnUntraced(function* (node: ReturnType<typeof pool>) {
    const first = yield* send(set, 7n);
    yield* node.forget(0);
    yield* Lookout.tell({ hash: first.hashes[0]!, nonce: 0, became: "lost" }, alice.address);
    node.state.answersIn = 100;
    return first;
  });

  for (const [name, taking] of [
    ["the next send", () => send(set, 3n)],
    ["a send that chose it", () => send({ ...set, nonce: 0 }, 3n)],
    ["a send of the program's own", () => Signer.Nonces.serial.use(alice.address, ANVIL, 1, own)],
  ] as const) {
    it.effect(`${name} is taking it: a raise of the lost one sends nothing`, () =>
      on((node) =>
        Effect.gen(function* () {
          const first = yield* lost(node);
          const taken = yield* Effect.forkChild(taking());
          yield* TestClock.adjust(50);
          const raising = yield* Effect.forkChild(Tx.speedUp(first, { fees }));
          yield* TestClock.adjust("1 second");
          assert.strictEqual(yield* Fiber.join(raising), first);
          yield* Fiber.join(taken);
          assert.strictEqual(node.sends.filter((raw) => valueOf(raw) === 7n).length, 1);
        }),
      ),
    );
  }

  /** What a program sends itself, at a nonce it took: 100 ms on its way. */
  const own = () => Effect.sleep(100);

  it.effect("a program sent something itself there: it is not known to be ours to replace", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* lost(node);
        yield* Effect.all(
          [Signer.Nonces.serial.use(alice.address, ANVIL, 1, own), TestClock.adjust(100)],
          {
            concurrency: 2,
          },
        );
        assert.strictEqual(yield* Tx.speedUp(first, { fees }), first);
        assert.strictEqual(yield* Tx.cancel(first, { fees }), first);
        assert.strictEqual(node.sends.length, 1);
      }),
    ),
  );

  it.effect("two that chose the same one: the second leaves once the first is answered", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.answersIn = 1000;
        const both = yield* Effect.forkChild(
          Effect.all([send({ ...set, nonce: 0 }, 1n), send({ ...set, nonce: 0 }, 2n)], {
            concurrency: 2,
          }),
        );
        yield* TestClock.adjust(500);
        assert.deepStrictEqual(node.sends.map(valueOf), [1n]);
        yield* TestClock.adjust("2 seconds");
        yield* Fiber.join(both);
        assert.deepStrictEqual(node.paid(), [2n]);
      }),
    ),
  );

  it.effect("the next send takes the one after a nonce another send is taking", () =>
    on((node) =>
      Effect.gen(function* () {
        // the count was read: what comes next is known here
        yield* send(set, 1n);
        node.state.answersIn = 100;
        const sending = yield* Effect.forkChild(
          Effect.all([send({ ...set, nonce: 1 }, 2n), send(set, 3n)], { concurrency: 2 }),
        );
        yield* TestClock.adjust("1 second");
        assert.deepStrictEqual(
          (yield* Fiber.join(sending)).map(({ nonces }) => nonces),
          [[1], [2]],
        );
        assert.deepStrictEqual(node.paid(), [1n, 2n, 3n]);
      }),
    ),
  );

  it.effect("and when that one is refused, its nonce is the next one taken", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.answersIn = 100;
        node.state.refuses = (raw) => (valueOf(raw) === 1n ? "transaction underpriced" : undefined);
        const chosen = Effect.exit(send({ ...set, nonce: 0 }, 1n));
        const sending = yield* Effect.forkChild(
          Effect.all([chosen, send(set, 2n)], { concurrency: 2 }),
        );
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(sending);
        node.state.answersIn = 0;
        assert.deepStrictEqual((yield* send(set, 3n)).nonces, [0]);
        assert.deepStrictEqual(node.paid(), [3n, 2n]);
      }),
    ),
  );

  it.effect("a hole that is being filled, and a send that chose it: it is not cancelled", () =>
    on((node) =>
      Effect.gen(function* () {
        const pipelined = Signer.privateKey(keyOf(alice), {
          nonces: Signer.Nonces.pipelined({ inFlight: 2, gap: "fill" }),
        });
        node.state.price = "0x1";
        node.state.answersIn = 100;
        node.state.measuresIn = 200;
        node.state.refuses = (raw) => (valueOf(raw) === 1n ? "transaction underpriced" : undefined);
        const both = yield* Effect.forkChild(
          Effect.all(
            [
              Effect.exit(send(set, 1n)),
              send(set, 2n),
              Effect.delay(send({ ...set, nonce: 0 }, 3n), 100),
            ],
            {
              concurrency: 3,
            },
          ).pipe(Effect.provide(pipelined)),
        );
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(both);
        assert.deepStrictEqual(node.paid(), [3n, 2n]);
        assert.isFalse(node.sends.some(isEmpty));
      }),
    ),
  );

  it.effect("a hole that cannot be filled, and a send that took it: it is not given again", () =>
    on((node) =>
      Effect.gen(function* () {
        const pipelined = Signer.privateKey(keyOf(alice), {
          nonces: Signer.Nonces.pipelined({ inFlight: 2, gap: "fill" }),
        });
        node.state.price = "0x1";
        node.state.gas = "no number";
        node.state.answersIn = 100;
        node.state.measuresIn = 200;
        node.state.refuses = (raw) => (valueOf(raw) === 1n ? "transaction underpriced" : undefined);
        const sending = yield* Effect.forkChild(
          Effect.all(
            [
              Effect.exit(send(set, 1n)),
              send(set, 2n),
              Effect.delay(send({ ...set, nonce: 0 }, 3n), 100),
            ],
            { concurrency: 3 },
          ).pipe(Effect.provide(pipelined)),
        );
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(sending);
        node.state.answersIn = 0;
        // a node that is late: only the signer knows what is there
        node.state.count = 0;
        assert.deepStrictEqual((yield* send(set, 4n)).nonces, [2]);
        assert.deepStrictEqual(node.paid(), [3n, 2n, 4n]);
      }),
    ),
  );

  it.effect(
    "the count is read, and one before it is answered: a cancellation waits, and goes",
    () =>
      on((node) =>
        Effect.gen(function* () {
          const first = yield* send(set, 7n);
          node.state.answersIn = 1000;
          const gwei = 10n ** 9n;
          const raise = (times: bigint) => ({
            fees: { maxFeePerGas: times * 1000n * gwei, maxPriorityFeePerGas: times * 100n * gwei },
          });
          const raising = yield* Effect.forkChild(
            Effect.all([Tx.speedUp(first, raise(1n)), Tx.speedUp(first, raise(2n))], {
              concurrency: 2,
            }),
          );
          // the first raise is answered at 1 second, and the second one leaves then
          const sending = yield* Effect.forkChild(Effect.delay(send(open, 3n), 1200));
          yield* TestClock.adjust(1500);
          const cancelling = yield* Effect.forkChild(Tx.cancel(first, raise(4n)));
          yield* TestClock.adjust("15 seconds");
          yield* Fiber.join(raising);
          yield* Fiber.join(sending);
          assert.notStrictEqual(yield* Fiber.join(cancelling), first);
          assert.isTrue(isEmpty(node.has.get(0)!));
        }),
      ),
  );

  it.effect(
    "the count is read while the cancellation leaves: a raise still waits for its turn",
    () =>
      on((node) =>
        Effect.gen(function* () {
          const first = yield* send(set, 7n);
          node.state.answersIn = 1000;
          const cancelling = yield* Effect.forkChild(Tx.cancel(first, { fees }));
          yield* TestClock.adjust(100);
          const other = yield* Effect.forkChild(send(open, 3n));
          yield* TestClock.adjust(100);
          const more = { maxFeePerGas: 2n * 10n ** 12n, maxPriorityFeePerGas: 2n * 10n ** 11n };
          const raising = yield* Effect.forkChild(Tx.speedUp(first, { fees: more }));
          yield* TestClock.adjust("15 seconds");
          assert.strictEqual(yield* Fiber.join(raising), first);
          yield* Fiber.join(cancelling);
          yield* Fiber.join(other);
          assert.isTrue(isEmpty(node.has.get(0)!));
        }),
      ),
  );
});

describe("a wait that does not know of a raise", { concurrent: true }, () => {
  const paid = (node: ReturnType<typeof Ledger.make>) => node.chain().map(({ value }) => value);

  /** Seconds go by, with a block every so often. */
  const pass = Effect.fnUntraced(function* (
    node: ReturnType<typeof Ledger.make>,
    seconds: number,
    every = Number.POSITIVE_INFINITY,
  ) {
    for (let second = 1; second <= seconds; second++) {
      yield* TestClock.adjust("1 second");
      if (second % every === 0) node.mine();
    }
  });

  const onLedger = <A, E>(
    test: (node: ReturnType<typeof Ledger.make>) => Effect.Effect<A, E, any>,
  ) => {
    const node = Ledger.make();
    return test(node).pipe(Effect.provide(Alice), node.provide) as Effect.Effect<A, E>;
  };

  it.effect.each([
    ["of this program", (press) => press],
    ["of another program, or a wallet", elsewhere],
  ] as ReadonlyArray<readonly [string, typeof elsewhere]>)(
    "a raise %s waits, and no block comes for minutes: nothing is lost",
    ([, from]) =>
      onLedger((node) =>
        Effect.gen(function* () {
          const first = yield* send(set, 7n);
          yield* from(Tx.speedUp(first));
          const waiting = yield* Effect.forkChild(Effect.exit(Tx.wait(first)));
          yield* pass(node, 600);
          assert.isUndefined(waiting.pollUnsafe());
          node.mine();
          yield* pass(node, 60, 12);
          assert.isTrue(Exit.isSuccess(yield* Fiber.join(waiting)));
          assert.deepStrictEqual(paid(node), [7n]);
        }),
      ),
  );

  it.effect.each([
    ["Tx.speedUp", Tx.speedUp],
    ["Tx.cancel", Tx.cancel],
  ] as const)("a crash in %s: what `onSigned` saved finds what was mined", ([name, press]) =>
    onLedger((node) =>
      Effect.gen(function* () {
        const saved: Array<Signer.Signed> = [];
        const onSigned = (signed: Signer.Signed) => Effect.sync(() => void saved.push(signed));
        const first = yield* send(set, 7n);
        node.state.answersIn = 3000;
        const pressing = yield* Effect.forkChild(press(first, { onSigned }));
        yield* pass(node, 1);
        yield* Fiber.interrupt(pressing);
        node.state.answersIn = 0;
        assert.lengthOf(saved, 1);
        const last = Tx.fromSigned(saved[0]!);
        assert.strictEqual(node.at(0)?.hash, last.hashes[0]);
        // the program starts again, and has the two that it stored
        const waits = [first, last].map((stored) =>
          Effect.forkChild(Effect.exit(elsewhere(Tx.wait(stored)))),
        );
        const [ofFirst, ofLast] = yield* Effect.all(waits);
        node.mine();
        yield* pass(node, 60, 12);
        const found = yield* Fiber.join(ofLast!);
        assert.strictEqual(
          Exit.isSuccess(found) && found.value[0]?.transactionHash,
          last.hashes[0],
        );
        // the wait on the payment never heard of the other one, and says what became of it
        assert.strictEqual(Exit.isSuccess(yield* Fiber.join(ofFirst!)), name === "Tx.speedUp");
        assert.deepStrictEqual(paid(node), [name === "Tx.speedUp" ? 7n : 0n]);
      }),
    ),
  );

  it.effect("a cancellation from elsewhere waits: the payment is lost only when it is over", () =>
    onLedger((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        yield* elsewhere(Tx.cancel(first));
        const waiting = yield* Effect.forkChild(Effect.flip(Tx.wait(first)));
        yield* pass(node, 600);
        assert.isUndefined(waiting.pollUnsafe());
        node.mine();
        yield* pass(node, 60, 12);
        const error = yield* Fiber.join(waiting);
        assert.strictEqual(error._tag === "TxDropped" && error.reason._tag, "Cancelled");
      }),
    ),
  );

  it.effect("the raise is lost and refused: lost for the first is lost for the raise", () =>
    onLedger((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        const raised = yield* Tx.speedUp(first);
        assert.notStrictEqual(raised, first);
        node.forget(0);
        node.state.refuses = true;
        const waiting = yield* Effect.forkChild(Effect.flip(Tx.wait(first)));
        yield* pass(node, 200, 12);
        const error = yield* Fiber.join(waiting);
        assert.instanceOf(error, Tx.Lost);
        assert.deepStrictEqual(error.reason, { _tag: "UnknownTransaction", nonce: 0 });
        node.state.refuses = false;
        // the program signs it again: nothing of the first two comes back beside it
        const again = yield* Effect.forkChild(send(open, 7n));
        yield* pass(node, 60, 12);
        assert.deepStrictEqual((yield* Fiber.join(again)).nonces, [0]);
        assert.deepStrictEqual(paid(node), [7n]);
      }),
    ),
  );

  it.effect(
    "a nonce is missing below: the wait of a payment whose raise the node has goes on",
    () =>
      onLedger((node) =>
        Effect.gen(function* () {
          const before = yield* send(set, 1n);
          const first = yield* send(set, 7n);
          yield* Tx.speedUp(first);
          node.forget(0);
          node.state.refuses = true;
          const lost = yield* Effect.forkChild(Effect.flip(Tx.wait(before)));
          const waiting = yield* Effect.forkChild(Effect.exit(Tx.wait(first)));
          yield* pass(node, 600, 12);
          assert.instanceOf(yield* Fiber.join(lost), Tx.Lost);
          assert.isUndefined(waiting.pollUnsafe());
          // the one below is signed again: both are in the next block
          node.state.refuses = false;
          yield* send(set, 1n);
          yield* pass(node, 60, 12);
          assert.isTrue(Exit.isSuccess(yield* Fiber.join(waiting)));
          assert.deepStrictEqual(paid(node), [1n, 7n]);
        }),
      ),
  );

  it.effect(
    "a raise of an older pending is cut short, and refused: the wait knows the one that waits",
    () =>
      onLedger((node) =>
        Effect.gen(function* () {
          const before = yield* send(set, 1n);
          const first = yield* send(set, 7n);
          const raised = yield* Tx.speedUp(yield* Tx.speedUp(first));
          node.forget(0);
          // the same bytes as the first raise, and nobody hears that the node has better
          node.state.answersIn = 1000;
          const cut = yield* Tx.speedUp(first).pipe(Effect.timeoutOption(500), Effect.forkChild);
          yield* pass(node, 2);
          assert.isTrue(Option.isNone(yield* Fiber.join(cut)));
          Object.assign(node.state, { answersIn: 0, refuses: true });
          assert.strictEqual(node.at(1)?.hash, raised.hashes[0]);
          const lost = yield* Effect.forkChild(Effect.flip(Tx.wait(before)));
          const waiting = yield* Effect.forkChild(Effect.exit(Tx.wait(first)));
          yield* pass(node, 600, 12);
          assert.instanceOf(yield* Fiber.join(lost), Tx.Lost);
          const isOver = waiting.pollUnsafe() !== undefined;
          node.state.refuses = false;
          if (isOver) yield* send(set, 7n);
          yield* send(set, 1n);
          yield* pass(node, 60, 12);
          assert.deepStrictEqual(paid(node), [1n, 7n]);
          assert.isFalse(isOver);
        }),
      ),
  );

  it.effect(
    "the node that counts has nothing of the account, another has the raise: it goes on",
    () =>
      onLedger((node) =>
        Effect.gen(function* () {
          const first = yield* send(set, 7n);
          yield* Tx.speedUp(first);
          node.state.counts = false;
          const waiting = yield* Effect.forkChild(Effect.exit(Tx.wait(first)));
          yield* pass(node, 600);
          assert.isUndefined(waiting.pollUnsafe());
          node.mine();
          yield* pass(node, 60, 12);
          assert.isTrue(Exit.isSuccess(yield* Fiber.join(waiting)));
          assert.deepStrictEqual(paid(node), [7n]);
        }),
      ),
  );

  it.effect("a raise is still on its way: nothing is lost before it has its answer", () =>
    // the wait would end after two minutes and a few heads: the press comes just before that
    Effect.forEach(
      Array.from({ length: 20 }, (_, index) => 120 + index),
      (press) =>
        onLedger((node) =>
          Effect.gen(function* () {
            const first = yield* send(set, 7n);
            node.forget(0);
            node.state.refuses = true;
            const waiting = yield* Effect.forkChild(Effect.exit(Tx.wait(first)));
            yield* pass(node, press, 12);
            assert.isUndefined(waiting.pollUnsafe());
            // the node has it 37 seconds later, and says so then
            Object.assign(node.state, { refuses: false, arrivesIn: 37_000 });
            const raising = yield* Effect.forkChild(Tx.speedUp(first));
            yield* pass(node, 36, 12);
            assert.isUndefined(waiting.pollUnsafe(), `pressed after ${press} seconds`);
            yield* pass(node, 60, 12);
            yield* Fiber.join(raising);
            assert.isTrue(Exit.isSuccess(yield* Fiber.join(waiting)));
            assert.deepStrictEqual(paid(node), [7n]);
          }),
        ),
      { discard: true },
    ),
  );

  it.effect("pressed again around the time the first is lost, and refused: paid once", () =>
    // The wait ends after 145 seconds, or two minutes after a press that the node heard of. By day,
    // the seconds on both sides of each change from one to the other, and of the end.
    Effect.forEach(
      isNight
        ? Array.from({ length: 60 }, (_, index) => 120 + index)
        : [120, 121, 122, 130, 131, 133, 134, 142, 143, 144, 145, 146, 147, 160],
      (press) =>
        onLedger((node) =>
          Effect.gen(function* () {
            const first = yield* send(set, 7n);
            yield* Tx.speedUp(first);
            node.forget(0);
            Object.assign(node.state, { refuses: true, answersIn: 3000 });
            const waiting = yield* Effect.forkChild(Effect.flip(Tx.wait(first)));
            const raising = yield* Tx.speedUp(first).pipe(
              Effect.exit,
              Effect.delay(`${press} seconds`),
              Effect.forkChild,
            );
            yield* pass(node, 400, 12);
            assert.instanceOf(waiting.pollUnsafe() && (yield* Fiber.join(waiting)), Tx.Lost);
            assert.isTrue(Exit.isFailure(yield* Fiber.join(raising)));
            Object.assign(node.state, { refuses: false, answersIn: 0 });
            const again = yield* Effect.forkChild(send(open, 7n));
            yield* pass(node, 60, 12);
            yield* Fiber.join(again);
            assert.deepStrictEqual(paid(node), [7n], `pressed after ${press} seconds`);
          }),
        ),
      { discard: true },
    ),
  );

  it.effect(
    "lost while a raise is on its way, that is refused: its nonce is free, and no byte left",
    () =>
      onLedger((node) =>
        Effect.gen(function* () {
          const first = yield* send(set, 7n);
          const raised = yield* Tx.speedUp(first);
          node.forget(0);
          Object.assign(node.state, { refuses: true, arrivesIn: 3000 });
          const raising = yield* Effect.forkChild(Effect.exit(Tx.speedUp(raised)));
          yield* pass(node, 1);
          // as a wait on the first one says that had asked everything just before the press
          yield* Lookout.tell({ hash: first.hashes[0]!, nonce: 0, became: "lost" }, alice.address);
          yield* pass(node, 3);
          assert.isTrue(Exit.isFailure(yield* Fiber.join(raising)));
          Object.assign(node.state, { refuses: false, arrivesIn: 0 });
          // with every fee set, nothing is asked of the node first: the counter alone says the nonce
          assert.deepStrictEqual((yield* send(set, 7n)).nonces, [0]);
          yield* pass(node, 60, 12);
          assert.deepStrictEqual(paid(node), [7n]);
        }),
      ),
  );

  it.effect("one that authorized is lost while its raise is on its way: both nonces are free", () =>
    onLedger((node) =>
      Effect.gen(function* () {
        const first = (yield* Tx.submit(pay(bob.address, 7n), { fields: set }).pipe(
          Tx.delegate(simple7702.address),
        )) as Tx.Transactions;
        node.forget(0);
        Object.assign(node.state, { refuses: true, arrivesIn: 3000 });
        const raising = yield* Effect.forkChild(Effect.exit(Tx.speedUp(first)));
        yield* pass(node, 1);
        yield* Lookout.tell({ hash: first.hashes[0]!, nonce: 0, became: "lost" }, alice.address);
        yield* pass(node, 3);
        assert.isTrue(Exit.isFailure(yield* Fiber.join(raising)));
        Object.assign(node.state, { refuses: false, arrivesIn: 0 });
        assert.deepStrictEqual((yield* send(set, 7n)).nonces, [0]);
        assert.deepStrictEqual((yield* send(set, 8n)).nonces, [1]);
        yield* pass(node, 60, 12);
        assert.deepStrictEqual(paid(node), [7n, 8n]);
      }),
    ),
  );
});

describe("a raise that is refused after a reload", { concurrent: true }, () => {
  it.effect.each([
    ["serial", Signer.Nonces.serial],
    ["pipelined", Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" })],
  ] as const)("%s, beside a send: the payment keeps its nonce", ([, nonces]) =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        node.state.price = "0x1";
        node.state.answersIn = 100;
        node.state.refuses = (raw) =>
          valueOf(raw) === 7n ? "insufficient funds for gas * price + value" : undefined;
        // a transport of its own: this signer knows nothing of what was sent
        yield* Effect.gen(function* () {
          const both = yield* Effect.forkChild(
            Effect.all([Effect.flip(Tx.speedUp(first, { fees })), send(set, 100n)], {
              concurrency: 2,
            }),
          );
          yield* TestClock.adjust("1 second");
          const [error] = yield* Fiber.join(both);
          assert.strictEqual(error._tag, "SignerError");
          const next = yield* Effect.forkChild(send(set, 200n));
          yield* TestClock.adjust("1 second");
          yield* Fiber.join(next);
        }).pipe(Effect.provide(Signer.privateKey(keyOf(alice), { nonces })), elsewhere);
        assert.deepStrictEqual(node.paid(), [7n, 100n, 200n]);
      }),
    ),
  );
});

describe("Tx.speedUp and Tx.cancel, cut short or too late", { concurrent: true }, () => {
  const more = { maxFeePerGas: 2n * 10n ** 12n, maxPriorityFeePerGas: 2n * 10n ** 11n };

  it.effect("a cancellation cut short: the payment does not come back, and it goes again", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        node.state.answersIn = 1000;
        const cancelling = yield* Effect.forkChild(
          Tx.cancel(first, { fees }).pipe(Effect.timeoutOption(500)),
        );
        yield* TestClock.adjust(500);
        yield* Fiber.join(cancelling);
        node.state.answersIn = 0;
        // nobody has either of the two
        yield* node.forget(0);
        assert.strictEqual(yield* Tx.speedUp(first, { fees: more }), first);
        yield* looks;
        assert.isTrue(isEmpty(node.has.get(0)!));
        assert.strictEqual(node.sends.filter((raw) => valueOf(raw) === 7n).length, 1);
        // pressed again: the signer knows that a cancellation of its own is there
        assert.notStrictEqual(yield* Tx.cancel(first, { fees: more }), first);
      }),
    ),
  );

  it.effect("a payment cut short is not sent again: the program may have signed another", () =>
    on((node) =>
      Effect.gen(function* () {
        node.state.answersIn = 1000;
        for (const fields of [set, { ...set, nonce: 0 }]) {
          const paying = yield* Effect.forkChild(Effect.timeoutOption(send(fields, 7n), 500));
          yield* TestClock.adjust(500);
          yield* Fiber.join(paying);
          node.has.clear();
        }
        node.state.answersIn = 0;
        const again = yield* Effect.forkChild(send(open, 7n));
        // what was cut had three seconds to arrive
        yield* TestClock.adjust("3 seconds");
        yield* Fiber.join(again);
        yield* looks;
        assert.deepStrictEqual(node.paid(), [7n]);
      }),
    ),
  );

  it.effect("cut short before it is signed: the payment is kept as it was", () =>
    on((node) =>
      Effect.gen(function* () {
        const slow = Signer.make({
          address: alice.address,
          signMessage: () => Effect.never,
          signTypedData: () => Effect.never,
          signTransaction: () => Effect.never,
        });
        const first = yield* send(set, 7n);
        const cancelling = yield* Effect.forkChild(
          Tx.cancel(first, { fees }).pipe(Effect.provide(slow), Effect.timeoutOption(500)),
        );
        yield* TestClock.adjust(500);
        yield* Fiber.join(cancelling);
        yield* node.forget(0);
        yield* looks;
        assert.strictEqual(valueOf(node.has.get(0)!), 7n);
      }),
    ),
  );

  const tooLate = Effect.fnUntraced(function* (
    node: ReturnType<typeof pool>,
    first: Tx.Transactions,
    press: typeof Tx.speedUp,
  ) {
    node.use(0, first.hashes[0]);
    assert.strictEqual(yield* press(first, { fees: more }), first);
    node.unuse();
  });

  it.effect("mined by then, and a reorg takes it back: the payment goes again, once", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        yield* tooLate(node, first, Tx.speedUp);
        yield* node.forget(0);
        yield* looks;
        assert.deepStrictEqual(node.paid(), [7n]);
        assert.strictEqual(node.sends[0], node.has.get(0));
      }),
    ),
  );

  it.effect("the cancellation mined by then, and a reorg: the payment does not come back", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 7n);
        const cancelled = yield* Tx.cancel(first, { fees });
        yield* tooLate(node, cancelled, Tx.speedUp);
        yield* node.forget(0);
        for (const press of [Tx.speedUp, Tx.cancel]) {
          assert.strictEqual(yield* press(first, { fees: more }), first);
        }
        yield* looks;
        assert.isTrue(isEmpty(node.has.get(0)!));
      }),
    ),
  );

  it.effect("a send that chose its nonce, too late: what was there is kept", () =>
    on((node) =>
      Effect.gen(function* () {
        const { hashes } = yield* send(set, 7n);
        node.use(0, hashes[0]);
        assert.isTrue(Exit.isFailure(yield* Effect.exit(send({ ...set, nonce: 0 }, 3n))));
        node.unuse();
        yield* node.forget(0);
        yield* looks;
        assert.deepStrictEqual(node.paid(), [7n]);
      }),
    ),
  );

  it.effect("over, then one below it is lost: nothing is sent in its place", () =>
    on((node) =>
      Effect.gen(function* () {
        const first = yield* send(set, 1n);
        const second = yield* send(set, 7n);
        // another program cancelled it: it is paid again, at the next nonce
        yield* Lookout.tell({ hash: second.hashes[0]!, nonce: 1, became: "outrun" }, alice.address);
        yield* send(set, 7n);
        yield* node.forget(0, 1, 2);
        yield* Lookout.tell({ hash: first.hashes[0]!, nonce: 0, became: "lost" }, alice.address);
        assert.strictEqual(yield* Tx.speedUp(second, { fees }), second);
        assert.strictEqual(node.sends.length, 3);
        // the chain was taken back on purpose: nothing of before counts
        yield* Signer.Nonces.reset(alice.address);
        assert.notStrictEqual(yield* Tx.speedUp(second, { fees }), second);
      }),
    ),
  );
});

describe("Tx.speedUp and Tx.cancel of a list", { concurrent: true }, () => {
  it.effect("stopped half way: what was replaced is in the failure, and no call is left", () =>
    on((node) =>
      Effect.gen(function* () {
        const calls = [pay(bob.address, 1n), pay(bob.address, 2n), pay(bob.address, 3n)];
        const first = yield* sent(alice.address, calls, { fields: set });
        node.state.count = 0;
        node.state.refuses = (raw) => (parseTransaction(raw).nonce === 1 ? underpriced : undefined);
        const error = yield* Effect.flip(Tx.cancel(first, { fees }));
        assert(error._tag === "TxPartial");
        assert.deepStrictEqual(
          error.sent.others?.map((others) => others.length),
          [0, 0, 1],
        );
        assert.deepStrictEqual(error.sent.hashes, first.hashes);
        // whoever sends the calls from there on sends nothing twice
        assert.deepStrictEqual(calls.slice(error.failedAt), []);
        assert.strictEqual(error.cause._tag, "SignerError");
        assert.include(error.message, "Some of the transactions were replaced, and one was not");
      }),
    ),
  );

  it.effect("a raise goes first to last, and a cancellation last to first", () =>
    on((node) =>
      Effect.gen(function* () {
        const calls = [pay(bob.address, 1n), pay(bob.address, 2n), pay(bob.address, 3n)];
        const first = yield* sent(alice.address, calls, { fields: set });
        node.state.count = 0;
        const raised = yield* Tx.speedUp(first, { fees });
        yield* Tx.cancel(raised, { fees: { maxFeePerGas: 2n * 10n ** 12n } });
        const nonces = node.sends.map((raw) => parseTransaction(raw).nonce ?? 0);
        assert.deepStrictEqual(nonces.slice(3), [0, 1, 2, 2, 1, 0]);
      }),
    ),
  );

  it.effect("the first one refused: nothing was replaced, and it fails as it would alone", () =>
    on((node) =>
      Effect.gen(function* () {
        const calls = [pay(bob.address, 1n), pay(bob.address, 2n)];
        const first = yield* sent(alice.address, calls, { fields: set });
        node.state.count = 0;
        node.state.refuses = () => underpriced;
        const error = yield* Effect.flip(Tx.speedUp(first, { fees }));
        assert.strictEqual(error._tag, "SignerError");
      }),
    ),
  );
});

describe("Tx.speedUp and Tx.cancel: who can", { concurrent: true }, () => {
  const whole: Tx.Transactions = {
    _tag: "Transactions",
    hashes: [`0x${"aa".repeat(32)}`],
    nonces: [4],
    fields: [{ nonce: 4, gas: 21_000n, gasPrice: 8n }],
    calls: [pay(bob.address)],
    from: alice.address,
    chainId: ANVIL,
  };

  /** Why something cannot be replaced, with this signer in context: the same for both. */
  const refusal = (pending: Tx.Pending) =>
    Effect.gen(function* () {
      const errors = [
        yield* Effect.flip(Tx.speedUp(pending)),
        yield* Effect.flip(Tx.cancel(pending)),
      ];
      const said = errors.map((error) => {
        assert(error._tag === "TxUnsupported");
        assert.strictEqual(error.reason._tag, "Replacement");
        return error.message;
      });
      assert.strictEqual(said[0], said[1]);
      return said[0]!;
    });

  it.effect("a pending that does not hold its call: it says so, and asks nobody", () =>
    Effect.gen(function* () {
      const { calls: _, ...noCalls } = whole;
      const { fields: __, ...noFields } = whole;
      for (const pending of [
        noCalls,
        noFields,
        { ...whole, fields: [{ nonce: 4, gasPrice: 8n }] },
      ]) {
        assert.include(yield* refusal(pending), "does not hold the call that was sent");
      }
    }).pipe(scripted({ account: alice.address }).provide, onChain(ANVIL)),
  );

  it.effect("a handle: its user does it in the wallet", () =>
    Effect.gen(function* () {
      const handle = { _tag: "Handle", kind: "eip5792", id: "1", from: alice.address, chainId: 1 };
      assert.include(
        yield* refusal(handle as Tx.Handle),
        "has no nonce that this program can take",
      );
    }).pipe(scripted({ account: alice.address }).provide, onChain(ANVIL)),
  );

  const provider = {
    request: () => Promise.reject(new Error("asked")),
    on: () => {},
    removeListener: () => {},
  };
  it.effect.each([
    ["a wallet", Signer.wallet(provider), "in the wallet"],
    ["TestSigner", TestSigner.layer(), "test it with `Signer.privateKey`"],
  ] as const)("%s cannot, and says where it is done", ([, signer, said]) =>
    Effect.gen(function* () {
      const node = Ledger.make();
      assert.include(yield* refusal(whole).pipe(Effect.provide(signer), node.provide), said);
    }),
  );

  it.effect("several signers as one: the one that holds the account does it", () =>
    Effect.gen(function* () {
      const node = Ledger.make();
      const both = Signer.all([Signer.privateKey(keyOf(bob)), Alice]);
      yield* Effect.gen(function* () {
        const first = (yield* Tx.submit(pay(bob.address, 7n), {
          from: alice.address,
        })) as Tx.Transactions;
        const raised = yield* Tx.speedUp(first);
        assert.notStrictEqual(raised, first);
        yield* Tx.cancel(raised);
        node.mine();
        assert.deepStrictEqual(
          node.chain().map(({ value }) => value),
          [0n],
        );
      }).pipe(Effect.provide(both), node.provide);
    }),
  );

  const list: Tx.Transactions = {
    ...whole,
    hashes: [...whole.hashes, `0x${"ab".repeat(32)}`],
    nonces: [4, 5],
    fields: [...whole.fields!, { nonce: 5, gas: 21_000n, gasPrice: 8n }],
    calls: [...whole.calls!, pay(bob.address)],
  };
  it.effect.each([
    ["one, on another chain", { ...whole, chainId: 10 }, "ChainMismatch"],
    ["a list, on another chain", { ...list, chainId: 10 }, "ChainMismatch"],
    ["one, of another account", { ...whole, from: bob.address }, "Unauthorized"],
    ["a list, of another account", { ...list, from: bob.address }, "Unauthorized"],
  ] as const)("%s: it fails, whatever the account counts there", ([, pending, reason]) =>
    Effect.gen(function* () {
      const node = pool();
      node.state.mined = 9;
      for (const press of [Tx.speedUp, Tx.cancel]) {
        const pressing = press(pending, { fees }).pipe(Effect.provide(Alice), node.provide);
        const error = yield* Effect.flip(pressing);
        assert.strictEqual(error._tag === "SignerError" && error.reason._tag, reason);
      }
      assert.strictEqual(node.sends.length, 0);
    }),
  );

  it.effect("a signer of your own says it with `replace`: it is given all it needs", () =>
    Effect.gen(function* () {
      const asked: Array<Parameters<Signer.Sender["Service"]["replace"]>[0]> = [];
      const hash = `0x${"bb".repeat(32)}` as const;
      const signer = scripted({
        replace: (request) => Effect.sync(() => (asked.push(request), hash)),
      });
      const next = yield* Tx.speedUp(whole, { fees: { gasPrice: 9n } }).pipe(signer.provide);
      assert.deepStrictEqual([next.hashes, next.others], [[hash], [whole.hashes]]);
      assert.deepInclude(asked[0], {
        call: whole.calls![0]!,
        from: alice.address,
        chainId: ANVIL,
        fields: { nonce: 4, gas: 21_000n, gasPrice: 9n },
      });
      // the fields say the nonce too
      const { nonces: _, ...unsaid } = whole;
      yield* Tx.speedUp(unsaid, { fees: { gasPrice: 9n } }).pipe(signer.provide);
      assert.deepStrictEqual(asked[1], asked[0]);
      // the same bytes again: nothing changed
      const same = scripted({ replace: () => Effect.succeed(whole.hashes[0]!) });
      assert.strictEqual(yield* Tx.speedUp(whole, { fees: {} }).pipe(same.provide), whole);
    }).pipe(onChain(ANVIL)),
  );
});

describe("on Besu, which counts the base fee in what is paid", { concurrent: true }, () => {
  const gwei = 10n ** 9n;
  const paid = { fields: { gas: 21_000n, maxFeePerGas: 60n * gwei, maxPriorityFeePerGas: gwei } };

  const onBesu = <A, E>(
    test: (
      node: ReturnType<typeof Ledger.make>,
      first: Tx.Transactions,
    ) => Effect.Effect<A, E, any>,
  ) => {
    const node = Ledger.make();
    Object.assign(node.state, { client: "besu", base: 50n * gwei + 1n });
    return Effect.gen(function* () {
      const first = yield* Tx.submit(pay(bob.address, 7n), paid);
      return yield* test(node, first as Tx.Transactions);
    }).pipe(Effect.provide(Alice), node.provide) as Effect.Effect<A, E>;
  };

  it.effect.each([
    ["speedUp", Tx.speedUp, 7n],
    ["cancel", Tx.cancel, 0n],
  ] as const)(
    "%s: refused once, then a tenth of the base fee goes in the tip",
    ([, press, value]) =>
      onBesu((node, first) =>
        Effect.gen(function* () {
          const next = yield* press(first);
          const { cap, tip, ...last } = node.taken.at(-1)!;
          assert.strictEqual(last.value, value);
          assert.strictEqual(tip, higher(gwei) + 5n * gwei + 1n);
          assert.isTrue(cap >= node.state.base + tip);
          // what it went out with is what the pending says: the next press starts from there
          assert.deepInclude(next.fields![0], { maxFeePerGas: cap, maxPriorityFeePerGas: tip });
          yield* press(next);
          assert.strictEqual(node.taken.length, 3);
        }),
      ),
  );

  it.effect.each([
    ["over the limit", 595n, { maxGasPrice: 66n * gwei }],
    [
      "with fees of your own",
      500n,
      { fees: { maxFeePerGas: 90n * gwei, maxPriorityFeePerGas: 2n * gwei } },
    ],
  ] as const)("%s: the refusal, and the first one stands", ([, base, options]) =>
    onBesu((node, first) =>
      Effect.gen(function* () {
        node.state.base = (base * gwei) / 10n;
        const error = yield* Effect.flip(Tx.speedUp(first, options));
        assert.strictEqual(
          error._tag === "SignerError" && error.reason._tag,
          "ReplacementUnderpriced",
        );
        assert.deepStrictEqual(
          node.taken.map(({ value }) => value),
          [7n],
        );
      }),
    ),
  );
});

describe("the fees of a replacement", { concurrent: true }, () => {
  const gwei = 10n ** 9n;

  /** What each client asks of a replacement: its source, read in December 2026. */
  const tenth = (old: bigint, next: bigint) => next > old && next * 10n >= old * 11n;
  const clients = {
    // core/txpool/legacypool/list.go, Add
    geth: tenth,
    // crates/transaction-pool/src/config.rs: rounded up
    reth: tenth,
    // txnprovider/txpool/pool_replacement.go
    erigon: tenth,
    // TxPool/Comparison/CompareReplacedTxByFee.cs: a tenth that rounds to 0 is refused
    nethermind: (old: bigint, next: bigint) => next - old >= old / 10n && next > old,
  };
  const small = Array.from({ length: 200 }, (_, index) => BigInt(index));
  const olds = [...small, gwei - 1n, gwei, 37n * gwei + 3n, 10n ** 14n + 7n];

  it.each(Object.entries(clients))(
    "%s takes an eighth more, however small the fee is",
    (_, takes) => {
      for (const old of olds) assert.isTrue(takes(old, higher(old)), `${old}`);
    },
  );

  it("the lowest one is a tenth more, and never what every client would not take", () => {
    for (const old of olds) {
      assert.isTrue(tenth(old, lowest(old)), `${old}`);
      assert.isFalse(tenth(old, lowest(old) - 1n), `${old}`);
      assert.isTrue(lowest(old) <= higher(old), `${old}`);
    }
  });

  const market = (base: bigint, tip: bigint, price = base + tip): Market => ({
    base: Effect.succeed(base),
    tip: Effect.succeed(tip),
    price: Effect.succeed(price),
    blockGas: Effect.succeed(undefined),
    rule: twice,
  });
  const silent: Market = {
    base: Effect.die("asked"),
    tip: Effect.die("asked"),
    price: Effect.die("asked"),
    blockGas: Effect.die("asked"),
    rule: () => assert.fail("asked"),
  };
  const was = { maxFeePerGas: 80n, maxPriorityFeePerGas: 8n };

  it.effect.each([
    ["an eighth more", was, {}, market(1n, 1n), [91n, 10n]],
    ["what the node suggests, when that is more", was, {}, market(100n, 20n), [220n, 20n]],
    ["each on its own", was, {}, market(10n, 30n), [91n, 30n]],
    ["the limit, and a tip under it", was, { maxGasPrice: 90n }, market(100n, 95n), [90n, 90n]],
    ["a limit that is not reached", was, { maxGasPrice: 91n }, market(1n, 1n), [91n, 10n]],
    ["the lowest limit there is", was, { maxGasPrice: 88n }, market(1n, 1n), [88n, 10n]],
    [
      "both given",
      was,
      { fees: { maxFeePerGas: 81n, maxPriorityFeePerGas: 9n } },
      silent,
      [81n, 9n],
    ],
    ["the cap given", was, { fees: { maxFeePerGas: 200n } }, silent, [200n, 10n]],
    ["a cap given under the tip", was, { fees: { maxFeePerGas: 9n } }, silent, [9n, 9n]],
    ["the tip given", was, { fees: { maxPriorityFeePerGas: 95n } }, silent, [95n, 95n]],
    ["a gas price given, for both", was, { fees: { gasPrice: 99n } }, silent, [99n, 99n]],
    [
      "given, and at the limit",
      was,
      { fees: { gasPrice: 99n }, maxGasPrice: 99n },
      silent,
      [99n, 99n],
    ],
    [
      "the tip given, and the other one held under the limit",
      was,
      { fees: { maxPriorityFeePerGas: 9n }, maxGasPrice: 89n },
      silent,
      [89n, 9n],
    ],
  ] as const)("%s", ([, old, options, node, [maxFeePerGas, maxPriorityFeePerGas]]) =>
    Effect.gen(function* () {
      const next = yield* raise(old, options, node);
      assert.deepStrictEqual(next, { maxFeePerGas, maxPriorityFeePerGas });
    }).pipe(onChain(1)),
  );

  it.effect.each([
    ["an eighth more", {}, market(1n, 1n), 91n],
    ["what the node suggests", {}, market(1n, 1n, 400n), 400n],
    ["given", { fees: { gasPrice: 100n } }, silent, 100n],
    ["given as a cap", { fees: { maxFeePerGas: 100n } }, silent, 100n],
  ] as const)("of a gas price: %s", ([, options, node, gasPrice]) =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* raise({ gasPrice: 80n }, options, node), { gasPrice });
    }).pipe(onChain(1)),
  );

  it.effect.each([
    ["the cap", was, { maxFeePerGas: 99n }],
    ["the tip", was, { maxPriorityFeePerGas: 99n }],
    ["the gas price", { gasPrice: 80n }, { gasPrice: 99n }],
    ["the cap, too low for a node as well", { ...was, maxFeePerGas: 200n }, { maxFeePerGas: 99n }],
  ] as const)("%s given, over the limit: it is never lowered", ([, old, fees]) =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(raise(old, { fees, maxGasPrice: 92n }, silent));
      assert(error._tag === "SignerError");
      assert.deepStrictEqual(error.reason, {
        _tag: "GasPriceTooHigh",
        gasPrice: 99n,
        maxGasPrice: 92n,
      });
    }).pipe(onChain(1)),
  );

  it.effect("a limit under a tenth more: refused here, as the node would", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(raise(was, { maxGasPrice: 87n }, market(1n, 1n)));
      assert(error._tag === "SignerError");
      assert.strictEqual(error.reason._tag, "ReplacementUnderpriced");
      assert.include(error.message, "88 wei a unit of gas or more, and `maxGasPrice` is 87");
    }).pipe(onChain(1)),
  );
});
