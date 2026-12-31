import { assert, describe, expectTypeOf, it } from "@effect/vitest";
import { Cause, Context, Data, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { keccak256 } from "viem";
import { type Call, Delegation, Signer, type Transport, Tx } from "../../../src/index.ts";
import { MockProvider, TestSigner } from "../../../src/testing.ts";
import { simple7702 } from "../../fixtures/delegates.ts";
import { Alice, alice, ANVIL, bob, keyOf, pay } from "./kit.ts";
import { nonceOf, pool, send, set, valueOf } from "./pool.ts";

// A program has each signed transaction before its bytes leave. It saves them: a crash between two
// lines leaves it able to say what may have been sent, and to send the same bytes again.

class Full extends Data.TaggedError("Full")<{ readonly table: string }> {}
const full = Effect.fail(new Full({ table: "payments" }));

type OnSigned = NonNullable<Tx.OnSigned<Full>["onSigned"]>;

/** What was saved, each with how many transactions the node had been given by then. */
const saving = (node: ReturnType<typeof pool>) => {
  const saved: Array<Signer.Signed & { readonly sent: number; readonly of: unknown }> = [];
  const onSigned: OnSigned = (signed, of) =>
    Effect.sync(() => void saved.push({ ...signed, sent: node.sends.length, of }));
  return { saved, onSigned };
};

const payment = pay(bob.address, 7n);

const more = { maxFeePerGas: 2n * 10n ** 10n, maxPriorityFeePerGas: 10n ** 10n };

type Verb = (
  sent: Tx.Pending,
  onSigned: OnSigned,
) => Effect.Effect<unknown, Tx.Failure<unknown> | Full, Signer.Sender | Transport.Transport>;

/** The four verbs, each of which sends one transaction where a payment is there already. */
const verbs: Readonly<Record<string, Verb>> = {
  "Tx.submit": (_, onSigned) => Tx.submit(payment, { fields: set, onSigned }),
  "Tx.send": (_, onSigned) => Tx.send(payment, { fields: set, onSigned }),
  "Tx.speedUp": (sent, onSigned) => Tx.speedUp(sent, { fees: more, onSigned }),
  "Tx.cancel": (sent, onSigned) => Tx.cancel(sent, { fees: more, onSigned }),
};

describe("onSigned", () => {
  for (const [name, verb] of Object.entries(verbs)) {
    it.effect(`${name}: has the transaction once, signed, before its bytes leave`, () => {
      const node = pool();
      const { saved, onSigned } = saving(node);
      return Effect.gen(function* () {
        const first = yield* send();
        const sending = yield* Effect.forkChild(verb(first, onSigned));
        yield* TestClock.adjust("1 second");
        assert.lengthOf(saved, 1);
        const [{ sent, of, ...signed }] = saved as [(typeof saved)[number]];
        assert.strictEqual(sent, 1);
        const kind = { "Tx.speedUp": "raise", "Tx.cancel": "cancel" }[name] ?? "send";
        assert.deepStrictEqual(of, { call: 0, kind });
        assert.lengthOf(node.sends, 2);
        const raw = node.sends[1]!;
        const nonce = name === "Tx.submit" || name === "Tx.send" ? 1 : 0;
        assert.deepStrictEqual(signed, {
          raw,
          hash: keccak256(raw),
          nonce,
          from: alice.address,
          chainId: ANVIL,
        });
        assert.strictEqual(nonceOf(raw), nonce);
        yield* Fiber.interrupt(sending);
      }).pipe(Effect.provide(Alice), node.provide);
    });

    it.effect(`${name}: when it fails, nothing is sent, and it fails with that`, () => {
      const node = pool();
      return Effect.gen(function* () {
        const first = yield* send();
        const failure = yield* Effect.flip(verb(first, () => full));
        assert.instanceOf(failure, Full);
        const died = yield* Effect.exit(verb(first, () => Effect.die("a bug")));
        assert.isTrue(Exit.isFailure(died) && Cause.hasDies(died.cause));
        const thrown = yield* Effect.exit(
          verb(first, () => {
            throw new Error("a bug");
          }),
        );
        assert.isTrue(Exit.isFailure(thrown) && Cause.hasDies(thrown.cause));
        assert.lengthOf(node.sends, 1);
        // the nonce is free: the next one takes it, and nothing is asked of the node to know that
        const asks = yield* node.asks(send());
        assert.deepStrictEqual(asks, ["eth_sendRawTransaction"]);
        assert.deepStrictEqual(node.sends.map(nonceOf), [0, 1]);
      }).pipe(Effect.provide(Alice), node.provide);
    });

    it.effect(`${name}: cut while it saves, nothing is sent, and the nonce is free`, () => {
      const node = pool();
      return Effect.gen(function* () {
        const first = yield* send();
        const sending = yield* Effect.forkChild(verb(first, () => Effect.never));
        yield* TestClock.adjust("1 second");
        yield* Fiber.interrupt(sending);
        yield* send();
        assert.deepStrictEqual(node.sends.map(nonceOf), [0, 1]);
      }).pipe(Effect.provide(Alice), node.provide);
    });
  }

  it.effect("crashes: what was saved is sent by another process, and is paid once", () => {
    const node = pool();
    const { saved, onSigned } = saving(node);
    return Effect.gen(function* () {
      // the bytes left, the node has them, and the program ends before it hears so
      node.state.answersIn = 5_000;
      const sending = yield* Effect.forkChild(Tx.submit(payment, { fields: set, onSigned }));
      yield* TestClock.adjust("1 second");
      yield* Fiber.interrupt(sending);
      node.state.answersIn = 0;
      const [{ raw, hash, nonce }] = saved as [(typeof saved)[number]];
      assert.deepStrictEqual(node.sends, [raw]);
      const pending = Tx.fromSigned(saved[0]!);
      assert.deepStrictEqual([pending.hashes, pending.nonces], [[hash], [nonce]]);
      // it can be sent again as it is, and with more fees: at its nonce, it is paid once
      yield* Tx.speedUp(pending, { fees: more }).pipe(Effect.provide(Alice));
      assert.deepStrictEqual(node.paid(), [7n]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("needs a service: it has the one that is around the send", () => {
    class Table extends Context.Service<
      Table,
      { readonly save: (hash: string) => Effect.Effect<void> }
    >()("Table") {}
    const node = pool();
    const rows: Array<string> = [];
    return Effect.gen(function* () {
      const { hashes } = yield* Tx.submit(payment, {
        fields: set,
        onSigned: ({ hash }) => Table.use(({ save }) => save(hash)),
      }).pipe(
        // also with a signer that runs it on its own, as one over a callback does
        Effect.updateService(Signer.Sender, (sender) => ({
          ...sender,
          submit: ({ onSigned, ...request }) =>
            sender.submit({
              ...request,
              onSigned: (...given) => Effect.promise(() => Effect.runPromise(onSigned!(...given))),
            }),
        })),
        Effect.provideService(Table, {
          save: (hash) => Effect.sync(() => void rows.push(hash)),
        }),
      );
      assert.deepStrictEqual(rows, [...hashes!]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("a list: when the second one is not saved, the first is out, and is said", () => {
    const node = pool();
    let count = 0;
    const second = () => Effect.suspend(() => (++count === 2 ? full : Effect.void));
    return Effect.gen(function* () {
      const failure = yield* Effect.flip(submitting(second));
      assert(failure._tag === "TxPartial");
      assert.deepStrictEqual([failure.failedAt, failure.sent.nonces], [1, [0]]);
      assert.include(failure.message, "`onSigned` failed");
      assert.instanceOf(whyOf(failure), Full);
      assert.deepStrictEqual(node.sends.map(valueOf), [1n]);
      yield* send();
      assert.deepStrictEqual(node.sends.map(nonceOf), [0, 1]);
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("a list: a bug of `onSigned` is said too, and is in what a log shows", () => {
    const node = pool();
    let count = 0;
    const buggy = () =>
      Effect.sync(() => {
        if (++count === 2) throw new TypeError("a bug");
      });
    return Effect.gen(function* () {
      const failure = yield* Effect.flip(submitting(buggy));
      assert(failure._tag === "TxPartial");
      assert.instanceOf(whyOf(failure), TypeError);
      assert.include(Cause.pretty(Cause.fail(failure)), "TypeError: a bug");
    }).pipe(Effect.provide(Alice), node.provide);
  });

  /** What `onSigned` failed with, where a part of a list was sent. */
  const whyOf = ({ cause }: Tx.Partial) =>
    cause._tag === "SignerError" && cause.cause?._tag === "UnknownError"
      ? cause.cause.cause
      : undefined;

  /** Three payments of one step, that need not go as one. */
  const submitting = (onSigned: OnSigned) => {
    const calls: ReadonlyArray<Call.Call<unknown>> = [1n, 2n, 3n].map((value) =>
      pay(bob.address, value),
    );
    return Tx.submit(
      { _tag: "Calls", calls, atomic: false, from: alice.address, chainId: ANVIL },
      { fields: set, onSigned },
    );
  };

  it.effect("says which call it is for, and whether it makes it or takes it back", () => {
    const node = pool();
    const { saved, onSigned } = saving(node);
    const heard = () => saved.splice(0).map(({ nonce, of }) => [nonce, of]);
    const each = (kind: string) => [0, 1, 2].map((call) => [call, { call, kind }]);
    const twice = { maxFeePerGas: 4n * 10n ** 10n, maxPriorityFeePerGas: 2n * 10n ** 10n };
    return Effect.gen(function* () {
      const sent = yield* submitting(onSigned);
      assert.deepStrictEqual(heard(), each("send"));
      const raised = yield* Tx.speedUp(sent, { fees: more, onSigned });
      assert.deepStrictEqual(heard(), each("raise"));
      const cancelled = yield* Tx.cancel(raised, { fees: twice, onSigned });
      assert.deepStrictEqual(heard(), each("cancel").toReversed());
      // it is the cancellation that is sped up: nobody is paid by it
      yield* Tx.speedUp(cancelled, { fees: { maxFeePerGas: 10n ** 11n }, onSigned });
      assert.deepStrictEqual(heard(), each("cancel"));
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("a nonce that was used elsewhere: it has the one that is sent at the next", () => {
    const node = pool();
    const { saved, onSigned } = saving(node);
    // the signer read its count just before
    node.state.count = 0;
    node.use(0);
    return Effect.gen(function* () {
      yield* Tx.submit(payment, { fields: set, onSigned });
      assert.deepStrictEqual(
        saved.map(({ nonce }) => nonce),
        [0, 1],
      );
      assert.strictEqual(saved[1]!.raw, node.sends.at(-1));
    }).pipe(Effect.provide(Alice), node.provide);
  });

  it.effect("is not given the empty transaction that fills a hole", () => {
    const node = pool();
    Object.assign(node.state, { price: "0x3b9aca00" });
    const { saved, onSigned } = saving(node);
    const Fast = Signer.privateKey(keyOf(alice), {
      nonces: Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }),
    });
    node.state.answersIn = 1_000;
    node.state.refuses = (raw) => (valueOf(raw) === 1n ? "transaction underpriced" : undefined);
    return Effect.gen(function* () {
      const sending = yield* Effect.forkChild(
        Effect.all(
          [1n, 2n].map((value) =>
            Effect.exit(Tx.submit(pay(bob.address, value), { fields: set, onSigned })),
          ),
          { concurrency: "unbounded" },
        ),
      );
      yield* TestClock.adjust("20 seconds");
      yield* Fiber.join(sending);
      assert.deepStrictEqual(node.sends.map(valueOf), [1n, 2n, 0n]);
      assert.deepStrictEqual(
        saved.map(({ raw }) => valueOf(raw)),
        [1n, 2n],
      );
    }).pipe(Effect.provide(Fast), node.provide);
  });

  it.effect("has a batch as the one transaction it is, with the authorization in it", () => {
    const node = pool();
    Object.assign(node.state, { shows: true });
    const { saved, onSigned } = saving(node);
    return Effect.gen(function* () {
      yield* Tx.submit(payment, { fields: set, onSigned }).pipe(Tx.delegate(simple7702.address));
      assert.lengthOf(saved, 1);
      assert.strictEqual(saved[0]!.raw, node.sends[0]);
      assert.isTrue(saved[0]!.raw.startsWith("0x04"));
    }).pipe(Effect.provide(Alice.pipe(Delegation.batching(Delegation.simple7702))), node.provide);
  });
});

describe("onSigned, with a signer that sends by itself", () => {
  const refused = Effect.fnUntraced(function* (
    sending: Effect.Effect<unknown, { readonly _tag: string }, Signer.Sender | Transport.Transport>,
  ) {
    const failure = yield* Effect.flip(sending);
    assert(failure instanceof Tx.Unsupported);
    assert.strictEqual(failure.reason._tag, "Signing");
    assert.strictEqual(
      failure.message,
      "This signer works as a wallet does: it sends what it signs by itself, and `onSigned` would never run. Nothing was sent. Use a signer with a key. One of your own says with `signsHere` that it runs it",
    );
  });
  const never = () => Effect.die("it is never signed here");

  it.effect("a wallet is asked nothing at all, and neither is the node", () => {
    const provider = MockProvider.make([]);
    const node = pool();
    return Effect.gen(function* () {
      const asks = yield* node.asks(
        Effect.all([
          refused(Tx.send(payment, { onSigned: never })),
          refused(Tx.send([payment, payment], { onSigned: never })),
          refused(Tx.submit(payment, { onSigned: never })),
        ]),
      );
      assert.deepStrictEqual([asks, provider.requests], [[], []]);
    }).pipe(Effect.provide(Signer.wallet(provider)), node.provide);
  });

  it.effect("so does TestSigner, which holds no key", () => {
    const node = pool();
    return refused(Tx.send(payment, { onSigned: never })).pipe(
      Effect.provide(TestSigner.layer()),
      node.provide,
    );
  });

  it.effect("several signers as one: the account says it", () => {
    const provider = MockProvider.make([
      { method: "eth_accounts", respond: () => Effect.succeed([bob.address]) },
    ]);
    const node = pool();
    const { saved, onSigned } = saving(node);
    return Effect.gen(function* () {
      yield* refused(Tx.submit(payment, { from: bob.address, fields: set, onSigned }));
      assert.lengthOf(node.sends, 0);
      yield* Tx.submit(payment, { from: alice.address, fields: set, onSigned });
      assert.lengthOf(saved, 1);
    }).pipe(Effect.provide(Signer.all([Alice, Signer.wallet(provider)])), node.provide);
  });
});

it("onSigned: a send fails and needs as it does", () => {
  class Table extends Context.Service<Table, { readonly save: Effect.Effect<void, Full> }>()(
    "Table",
  ) {}
  const onSigned = () => Table.use(({ save }) => save);
  type Needs = Signer.Sender | Transport.Transport;
  const sent = Tx.send(payment, { onSigned });
  expectTypeOf<Extract<Effect.Error<typeof sent>, Full>>().toEqualTypeOf<Full>();
  expectTypeOf<Effect.Services<typeof sent>>().toEqualTypeOf<Needs | Table>();
  const submitted = Tx.submit([payment], { onSigned, batch: "never" });
  expectTypeOf<Extract<Effect.Error<typeof submitted>, Full>>().toEqualTypeOf<Full>();
  expectTypeOf<Effect.Services<typeof submitted>>().toEqualTypeOf<Needs | Table>();
  const raised = Tx.speedUp({} as Tx.Pending, { onSigned });
  expectTypeOf<Extract<Effect.Error<typeof raised>, Full>>().toEqualTypeOf<Full>();
  expectTypeOf<Effect.Services<typeof raised>>().toEqualTypeOf<Needs | Table>();
  // left out, nothing is added, also where the verb is given as a value
  const plain = Effect.succeed({} as Tx.Pending).pipe(Effect.flatMap(Tx.cancel));
  expectTypeOf<Effect.Services<typeof plain>>().toEqualTypeOf<Needs>();
  expectTypeOf<Effect.Error<typeof plain>>().toEqualTypeOf<
    Signer.Rejected | Tx.Unsupported | Tx.Lost | Tx.Partial | Signer.Error | Transport.Error
  >();
});
