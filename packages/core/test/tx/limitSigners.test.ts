import { assert, describe, it } from "@effect/vitest";
import { Effect, Fiber, Layer, Queue } from "effect";
import { TestClock } from "effect/testing";
import { Reader } from "../../src/call/Reader.ts";
import { Bundler, SmartAccount } from "../../src/erc4337.ts";
import { type Address, Delegation, Signer, Transport, Tx } from "../../src/index.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { TestSigner } from "../../src/testing.ts";
import * as MockPool from "../harness/mockPool.ts";
import { Alice, alice, bob, carol, keyOf, pay } from "../signer/local/kit.ts";

// Who may say that nothing was sent, once a time limit is over: a signer of this library that was
// asked for these calls. Whatever a program puts around one may have sent something else, or in
// another way, and nobody here knows it.

type Service = Signer.Sender["Service"];
type Any = Layer.Layer<Signer.Sender, any, any>;

const timeout = "1 minute";
const one = pay(bob.address);
const two = [pay(bob.address, 1n), pay(bob.address, 2n)];

/** A node that answers nothing any more, from the moment a test says so. */
const falling = () => {
  const node = MockPool.make();
  const state = { isSilent: false, asked: 0 };
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.updateService(Transport.Transport, (transport) => ({
        ...transport,
        request: (method, params) =>
          Effect.suspend(() => {
            if (!state.isSilent) return transport.request(method, params);
            state.asked++;
            return Effect.never;
          }),
      })),
      Effect.provideService(Reader, {
        read: () => Effect.suspend(() => (state.asked++, Effect.never)),
      } as Partial<Reader> as Reader),
      node.provide,
    );
  return { node, state, provide };
};

/** The failure of a step whose signer is asked, and waits for a node that never answers. */
const waiting = (signer: Any, from: Address.Address, calls: Tx.Step["calls"] = [one]) => {
  const { node, state, provide } = falling();
  return Effect.gen(function* () {
    const sender = yield* Signer.Sender;
    state.isSilent = true;
    const step: Tx.Step = { _tag: "Calls", calls, atomic: true, from, chainId: 31337 };
    const sending = yield* Tx.submit(step, { timeout }).pipe(
      Effect.provideService(Signer.Sender, sender),
      Effect.flip,
      Effect.forkChild,
    );
    yield* TestClock.adjust("1 minute");
    assert.isAbove(state.asked, 0, "the signer was not asked");
    assert.deepStrictEqual(node.sends, []);
    return yield* Fiber.join(sending);
  }).pipe(Effect.provide(signer), provide);
};

const isUnsent = (error: unknown) => {
  assert.instanceOf(error, Signer.Error);
  assert.deepStrictEqual(error.reason, { _tag: "TimedOut" });
};
const lostOf = (error: unknown): Tx.Lost => {
  assert.instanceOf(error, Tx.Lost);
  assert.deepStrictEqual(error.reason, { _tag: "TimedOut" });
  return error;
};

/** A signer of a program, over one of the library. */
const over = (inner: Any, submit: (inner: Service) => Service["submit"]): Any =>
  Layer.effect(Signer.Sender)(
    Effect.map(Signer.Sender, (sender) => ({ ...sender, submit: submit(sender) })),
  ).pipe(Layer.provide(inner));

const safe = `0x${"5a".repeat(20)}` as Address.Address;
const silentBundler = Layer.effect(Bundler.Bundler)(
  Effect.map(Transport.Transport, (transport) => ({
    transport,
    chainId: 31337,
    fees: Effect.never,
  })),
);
const Smart = SmartAccount.signer(SmartAccount.simple7702Delegated()).pipe(
  Layer.provide([Alice, silentBundler]),
);
const signers: Readonly<Record<string, readonly [Any, Address.Address, Tx.Step["calls"]?]>> = {
  "a key": [Alice, alice.address],
  "a key that batches": [
    Alice.pipe(Delegation.batching(Delegation.simple7702)),
    alice.address,
    two,
  ],
  "a key among several": [Signer.all([Alice, Signer.privateKey(keyOf(bob))]), alice.address],
  "a Safe": [Safe.signer(safe).pipe(Layer.provide([Alice, SafeQueue.memory])), safe],
  "a smart account": [Smart, alice.address],
  "a signer of the tests": [TestSigner.layer(), alice.address],
};

describe("a time limit, with the signers of the library", () => {
  for (const [name, [signer, from, calls]] of Object.entries(signers)) {
    it.effect(`${name}: nothing left yet, and it says so`, () =>
      Effect.map(waiting(signer, from, calls), isUnsent),
    );

    it.effect(`${name}, in one of a program: it may have sent something`, () =>
      Effect.map(
        waiting(
          over(signer, (inner) => (request) => inner.submit(request)),
          from,
          calls,
        ),
        (error) => assert.isUndefined(lostOf(error).pending),
      ),
    );
  }

  it.effect("one of a program among several: what it was given is not taken back", () =>
    Effect.gen(function* () {
      const program = over(Alice, () => () => Effect.never);
      const all = Signer.all([
        Signer.privateKey(keyOf(bob)),
        Layer.merge(program, Layer.effect(Signer.Signer)(Signer.Signer).pipe(Layer.provide(Alice))),
      ]);
      const { provide } = falling();
      const sending = yield* Tx.submit(one, { timeout, from: alice.address }).pipe(
        Effect.provide(all),
        provide,
        Effect.flip,
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 minute");
      lostOf(yield* Fiber.join(sending));
    }),
  );
});

describe("a time limit, with a signer of a program", () => {
  const extra = pay(carol.address, 7n);
  /**
   * The failure of a send of a minute, on a node that goes silent with its first transaction: once
   * it said that it has it, or before.
   */
  const sending = (signer: Any, calls: typeof one | typeof two, isAnswered: boolean = true) => {
    const { node, state, provide } = falling();
    const falls = Effect.updateService(Transport.Transport, (transport) => ({
      ...transport,
      request: (method, params) =>
        Effect.flatMap(transport.request(method, params), (answer) => {
          if (node.sends.length === 0) return Effect.succeed(answer);
          state.isSilent = true;
          return isAnswered ? Effect.succeed(answer) : Effect.never;
        }),
    }));
    return Effect.gen(function* () {
      const fiber = yield* Tx.submit(calls, { timeout }).pipe(
        Effect.provide(signer),
        falls,
        provide,
        Effect.flip,
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 minute");
      assert.lengthOf(node.sends, 1);
      return lostOf(yield* Fiber.join(fiber));
    });
  };
  const fields = { gas: 21_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
  const Key = over(Alice, (inner) => (request) => inner.submit({ ...request, fields }));

  it.effect("it notes a payment after it: the payment is named, and may not be made again", () =>
    Effect.gen(function* () {
      const noting = over(
        Alice,
        (inner) => (request) =>
          Effect.tap(inner.submit({ ...request, fields }), () =>
            inner.submit({ ...request, calls: [extra] }),
          ),
      );
      const error = yield* sending(noting, one);
      assert(error.pending?._tag === "Transactions");
      assert.deepStrictEqual(error.pending.calls, [one]);
    }),
  );

  it.effect("it pays a fee before them: the fee is not named as the calls", () =>
    Effect.gen(function* () {
      const paying = over(
        Alice,
        (inner) => (request) =>
          Effect.andThen(
            inner.submit({ ...request, calls: [extra], fields }),
            inner.submit(request),
          ),
      );
      const error = yield* sending(paying, one);
      assert.isUndefined(error.pending);
    }),
  );

  it.effect("it tops itself up with a send, and that is not named either", () =>
    Effect.gen(function* () {
      const topping = over(
        Alice,
        () => () =>
          Tx.send(extra, { fields }).pipe(
            Effect.provide(Alice),
            Effect.orDie,
            Effect.andThen(Effect.never),
          ),
      );
      const error = yield* sending(topping, one);
      assert.deepStrictEqual([error.pending, error.receipts], [undefined, []]);
    }),
  );

  for (const [name, signer] of [
    [
      "each call by itself",
      over(
        Alice,
        (inner) => (request) =>
          Effect.map(
            Effect.forEach(request.calls, (call) =>
              inner.submit({ ...request, calls: [call], fields }),
            ),
            (all) => all[0]!,
          ),
      ),
    ],
    ["the list as it is", Key],
  ] as const) {
    it.effect(`a list of which one left, ${name}: it is not said which`, () =>
      Effect.gen(function* () {
        const error = yield* sending(signer, two, false);
        assert.isUndefined(error.pending);
      }),
    );
  }

  it.effect("it refuses the list, after a fee: nobody says that nothing was sent", () =>
    Effect.gen(function* () {
      const { node, state, provide } = falling();
      const refusing = Layer.effect(Signer.Sender)(
        Effect.map(Signer.Sender, (inner) => ({
          ...inner,
          capabilities: () =>
            state.isSilent
              ? Effect.never
              : Effect.succeed({ atomic: "supported", unattended: true, all: {} } as const),
          submit: ((request) =>
            Effect.andThen(inner.submit({ ...request, calls: [extra], fields }), () => {
              state.isSilent = true;
              return Effect.fail(
                new Tx.Unsupported({ reason: { _tag: "Atomic" }, message: "Not together" }),
              );
            })) as Service["submit"],
        })),
      ).pipe(Layer.provide(Alice));
      const optional = {
        capabilities: { paymasterService: { url: "https://example.com", optional: true } },
      } as const;
      const fiber = yield* Tx.send(two, { timeout, ...optional }).pipe(
        Effect.provide(refusing),
        provide,
        Effect.flip,
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 minute");
      lostOf(yield* Fiber.join(fiber));
      assert.lengthOf(node.sends, 1);
    }),
  );

  it.effect("it sends in `onSigned`: the payment that is being saved is the one that is said", () =>
    Effect.gen(function* () {
      const { node, provide } = falling();
      const Bob = Signer.privateKey(keyOf(bob));
      const onSigned = () =>
        Tx.submit(extra, { fields }).pipe(Effect.provide(Bob), Effect.andThen(Effect.never));
      const fiber = yield* Tx.submit(one, { timeout, fields, onSigned }).pipe(
        Effect.provide(Alice),
        provide,
        Effect.flip,
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 minute");
      isUnsent(yield* Fiber.join(fiber));
      assert.lengthOf(node.sends, 1);
    }),
  );

  it.effect("its `Nonces` send from a fiber of their own: nothing leaves after the limit", () =>
    Effect.gen(function* () {
      const { node, provide } = falling();
      const queue = yield* Queue.unbounded<Effect.Effect<unknown>>();
      yield* Effect.forkChild(
        Effect.forever(
          Effect.flatMap(Queue.take(queue), (work) => Effect.delay(work, "2 minutes")),
        ),
      );
      const nonces: Signer.Nonces = {
        use: (_account, _chainId, _count, submit) =>
          Effect.gen(function* () {
            const transport = yield* Transport.Transport;
            const work = Effect.exit(submit(0)).pipe(
              Effect.provideService(Transport.Transport, transport),
            );
            yield* Queue.offer(queue, work as Effect.Effect<unknown>);
            return yield* Effect.never;
          }) as never,
      };
      const fiber = yield* Tx.submit(one, { timeout, fields }).pipe(
        Effect.provide(Signer.privateKey(keyOf(alice), { nonces })),
        provide,
        Effect.flip,
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 minute");
      isUnsent(yield* Fiber.join(fiber));
      yield* TestClock.adjust("10 minutes");
      assert.deepStrictEqual(node.sends, []);
    }),
  );
});
