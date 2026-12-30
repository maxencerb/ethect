import { assert } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Schedule } from "effect";
import { Bundler } from "../../src/erc4337.ts";
import { type Call, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth, Txpool } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { TestBundler } from "../../src/testing.ts";
import { Batching, deployed } from "../delegation/kit.ts";
import { between, Mine, setup } from "../erc4337/kit.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import * as Safes from "../harness/safes.ts";
import { alice, nobody, signerOf } from "../safe/owners.ts";
import { aheadOfTime, aLook, eventually, isDone, quickly } from "./kit.ts";
import { table } from "./table.ts";

// Two payments alike: the same person and the same amount, under two keys. The first one is signed and
// kept, and the program is killed before the bytes leave. The next program pays the second one first,
// which takes the nonce of the first. The money is counted on the chain: both are owed.

const amount = 7n;
const pay: Call.Encoded = { to: nobody, data: "0x", value: amount };
const paid = Eth.getBalance(nobody);

/** What leaves with a payment. */
const SENDS = ["eth_sendRawTransaction", "eth_sendRawTransactionSync", "eth_sendUserOperation"];

type Options = Partial<Tx.SendOnceOptions>;

/** What a program asks a node or a bundler. Of one that is killed, what it sends never leaves. */
const asks =
  (reached: (() => void) | undefined) =>
  (request: Transport.Transport["Service"]["request"]): typeof request =>
  (method, params) => {
    if (reached === undefined || !SENDS.includes(method)) return request(method, params);
    reached();
    return Effect.never;
  };

/** Programs that share a table, and know nothing else of each other. */
const programs = <R>(
  calls: ReadonlyArray<Call.Encoded>,
  signer: (
    bundler: Layer.Layer<Bundler.Bundler, never, Bundler.Bundler>,
  ) => Layer.Layer<Signer.Sender, unknown, R>,
) => {
  const { rows, Table } = table();
  const run = (key: string, options: Options = {}, reached?: () => void) => {
    const asked = asks(reached);
    const bundler = Layer.effect(Bundler.Bundler)(between(asked)(Bundler.Bundler));
    return Tx.sendOnce(calls, { ...options, key }).pipe(
      quickly,
      Effect.provide(Layer.orDie(signer(bundler)), { local: true }),
      Effect.provide(Table, { local: true }),
      Effect.updateService(Transport.Transport, ({ request }) =>
        Transport.Transport.of({ request: asked(request) }),
      ),
    );
  };
  /** Signs, keeps what it signed, and is no more. */
  const killed = Effect.fnUntraced(function* (key: string, options?: Options) {
    let isDead = false;
    yield* Effect.forkDetach(run(key, options, () => (isDead = true)));
    yield* eventually(() => isDead);
  });
  /** The next program: a payment that was dropped is made by the next call. */
  const next = (key: string, options?: Options) =>
    run(key, options).pipe(
      Effect.retry({
        while: (error) => error._tag === "TxDropped",
        schedule: Schedule.recurs(1),
      }),
    );
  return { run, killed, next, rows };
};

/** A node that suggests this tip. */
const onTip = (tip: bigint) =>
  Effect.updateService(Transport.Transport, ({ request }) =>
    Transport.Transport.of({
      request: (method, params) =>
        method === "eth_maxPriorityFeePerGas"
          ? Effect.succeed(`0x${tip.toString(16)}`)
          : request(method, params),
    }),
  );

const key = () => signerOf(alice);
const senders = {
  "a key": { calls: [pay], signer: key, made: Effect.void },
  "a key that batches": {
    calls: [pay, { ...pay, value: 0n }],
    signer: () => Batching,
    made: Effect.asVoid(deployed),
  },
  "a smart account": {
    calls: [pay],
    signer: (bundler: Layer.Layer<Bundler.Bundler, never, Bundler.Bundler>) =>
      Layer.provide(Mine(), bundler),
    made: Effect.gen(function* () {
      yield* setup;
      const me = yield* Effect.provide(Signer.address, Mine());
      yield* Anvil.setBalance(me, 10n ** 18n);
    }),
  },
};

hurriedAnvil("Tx.sendOnce, two payments alike and one that never left", (it) => {
  const gwei = 10n ** 9n;

  for (const [name, { calls, signer, made }] of Object.entries(senders)) {
    for (const moved of [false, true]) {
      it.effect(`${name}: both are paid, the fees ${moved ? "moved" : "are the same"}`, () =>
        Effect.gen(function* () {
          yield* made;
          const { killed, next, run } = programs(calls, signer);
          // the account is there, and has sent
          yield* run("before");
          const before = yield* paid;
          yield* killed("first");
          if (moved) yield* Anvil.mine(3);
          const second = yield* run("second");
          // deep enough to be final: what took the nonce is known at the first look
          yield* Anvil.mine(100);
          const first = yield* next("first");
          assert.strictEqual((yield* paid) - before, 2n * amount);
          assert.notStrictEqual(first[0]!.transactionHash, second[0]!.transactionHash);
          // asked again, each has its own
          assert.deepStrictEqual(yield* run("first"), first);
          assert.deepStrictEqual(yield* run("second"), second);
          assert.strictEqual((yield* paid) - before, 2n * amount);
        }).pipe(Effect.provide(TestBundler.layer())),
      );
    }
  }

  // both caps are the limit, but for the marks: they have to be there under it too
  for (const [name, { calls, signer, made }] of Object.entries(senders)) {
    it.effect(`${name}: both are paid under one limit on the fee`, () =>
      Effect.gen(function* () {
        yield* made;
        const { killed, next, run } = programs(calls, signer);
        yield* run("before");
        const before = yield* paid;
        yield* Anvil.setNextBlockBaseFeePerGas(gwei);
        yield* Anvil.mine(1);
        // a cap of 3 gwei is suggested
        const options = { maxGasPrice: (3n * gwei) / 2n };
        yield* killed("first", options);
        const second = yield* run("second", options);
        yield* Anvil.mine(100);
        const first = yield* next("first", options);
        assert.notStrictEqual(first[0]!.transactionHash, second[0]!.transactionHash);
        assert.strictEqual((yield* paid) - before, 2n * amount);
      }).pipe(Effect.provide(TestBundler.layer())),
    );
  }

  const waiting = Effect.repeat(Txpool.status(), { until: ({ pending }) => pending > 0 });

  it.effect("the first one says that it was dropped, and by what: its key is free", () =>
    Effect.gen(function* () {
      const { killed, run, rows } = programs([pay], key);
      yield* killed("first");
      const [second] = yield* run("second");
      yield* Anvil.mine(100);
      const dropped = yield* Effect.flip(run("first"));
      assert(dropped._tag === "TxDropped");
      assert.strictEqual(dropped.reason._tag, "Replaced");
      assert.strictEqual(dropped.replacedBy, second!.transactionHash);
      assert.deepStrictEqual(dropped.receipts, []);
      assert.isFalse(rows.has("first"));
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("what took its nonce is in a block that the chain has not: its key stays", () =>
    Effect.gen(function* () {
      const { killed, run, rows } = programs([pay], key);
      yield* killed("first");
      const [second] = yield* run("second");
      yield* Anvil.mine(100);
      const at = `0x${second!.blockNumber.toString(16)}`;
      // a reorg took that block, and this node still gives the receipt
      const reorged = Effect.updateService(Transport.Transport, ({ request }) =>
        Transport.Transport.of({
          request: (method, params) =>
            method === "eth_getBlockByNumber" && (params as ReadonlyArray<unknown>)[0] === at
              ? Effect.succeed(null)
              : request(method, params),
        }),
      );
      // the first one can still be mined: signed again, it would be paid twice
      const clock = aheadOfTime();
      const waiting = yield* Effect.forkChild(reorged(run("first")).pipe(clock.provide));
      yield* Effect.repeat(Effect.all([Anvil.mine(1), aLook, clock.skip(20_000)]), {
        until: () => isDone(waiting),
      });
      const lost = yield* Effect.flip(Fiber.join(waiting));
      assert.strictEqual(lost._tag, "TxLost");
      assert.isTrue(rows.has("first"));
      assert.strictEqual((yield* Effect.flip(run("first")))._tag, "TxDropped");
      assert.isFalse(rows.has("first"));
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect("the second one was sped up by another program: it is still the second one", () =>
    Effect.gen(function* () {
      const { killed, next, run } = programs([pay], key);
      const before = yield* paid;
      yield* killed("first");
      yield* Anvil.setAutomine(false);
      const sent = yield* Deferred.make<Tx.Pending>();
      const onSent = (pending: Tx.Pending) => Deferred.succeed(sent, pending);
      const second = yield* Effect.forkChild(run("second", { onSent }));
      yield* Effect.provide(
        Effect.flatMap(Deferred.await(sent), (pending) => Tx.speedUp(pending)),
        signerOf(alice),
      );
      yield* Anvil.mine(100);
      yield* Anvil.setAutomine(true);
      const [receipt] = yield* Fiber.join(second);
      const [first] = yield* next("first");
      assert.notStrictEqual(first!.transactionHash, receipt!.transactionHash);
      assert.strictEqual((yield* paid) - before, 2n * amount);
      assert.deepStrictEqual(yield* run("second"), [receipt!]);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  it.effect(
    "the first one takes the place of the second, which waits: the second is paid too",
    () =>
      Effect.gen(function* () {
        const { killed, next, run } = programs([pay], key);
        const before = yield* paid;
        // signed while the fees were high
        yield* Anvil.setNextBlockBaseFeePerGas(100n * gwei);
        yield* Anvil.mine(1);
        yield* onTip(5n * gwei)(killed("first"));
        yield* Anvil.setNextBlockBaseFeePerGas(gwei);
        yield* Anvil.mine(1);
        yield* Anvil.setAutomine(false);
        const second = yield* Effect.forkChild(Effect.flip(run("second")));
        yield* waiting;
        const left = yield* Deferred.make<void>();
        const onSent = () => Deferred.succeed(left, undefined);
        const first = yield* Effect.forkChild(run("first", { onSent }));
        yield* Deferred.await(left);
        yield* Anvil.mine(100);
        yield* Anvil.setAutomine(true);
        const [receipt] = yield* Fiber.join(first);
        const dropped = yield* Fiber.join(second);
        assert.strictEqual(dropped._tag, "TxDropped");
        const [paidToo] = yield* next("second");
        assert.notStrictEqual(paidToo!.transactionHash, receipt!.transactionHash);
        assert.strictEqual((yield* paid) - before, 2n * amount);
      }).pipe(Effect.provide(TestBundler.layer())),
  );

  // the bytes may be with a node already: a refusal would say that nothing was signed
  it.effect("signed at a high fee, then asked under a limit: it leaves at the fee it has", () =>
    Effect.gen(function* () {
      const { killed, run, rows } = programs([pay], key);
      const before = yield* paid;
      const at = (base: bigint) =>
        Effect.andThen(Anvil.setNextBlockBaseFeePerGas(base), Anvil.mine(1));
      yield* at(50n * gwei);
      yield* killed("first");
      yield* at(5n * gwei);
      yield* Anvil.setAutomine(false);
      const limit = 6n * gwei;
      const sent = yield* Deferred.make<Tx.Pending>();
      const onSent = (pending: Tx.Pending) => Deferred.succeed(sent, pending);
      const first = yield* Effect.forkChild(
        Effect.flip(run("first", { maxGasPrice: limit, onSent })),
      );
      const pending = yield* Deferred.await(sent);
      assert(pending._tag === "Transactions");
      const cap = pending.fields![0]!.maxFeePerGas!;
      assert.isTrue(cap > 100n * gwei);
      // what takes its place pays a tenth more, so it is not under that limit
      const under = yield* Tx.cancel(pending, { maxGasPrice: limit }).pipe(
        Effect.provide(signerOf(alice)),
        Effect.flip,
      );
      assert.deepPropertyVal(under, "reason", { _tag: "ReplacementUnderpriced" });
      yield* Effect.provide(Tx.cancel(pending), signerOf(alice));
      yield* Anvil.mine(100);
      yield* Anvil.setAutomine(true);
      const dropped = yield* Fiber.join(first);
      assert.deepPropertyVal(dropped, "reason", { _tag: "Cancelled" });
      assert.strictEqual(yield* paid, before);
      // the key is free, and pays under the limit
      assert.isFalse(rows.has("first"));
      const [receipt] = yield* run("first", { maxGasPrice: limit });
      const paidFor = yield* Eth.getTransactionByHash(receipt!.transactionHash);
      assert.isTrue(paidFor?.type === "eip1559" && paidFor.maxFeePerGas <= limit);
      assert.strictEqual((yield* paid) - before, amount);
    }).pipe(Effect.provide(TestBundler.layer())),
  );

  // what the reference says in bold: ask first for what was signed
  it.effect("in a Safe, the two are one transaction of the Safe", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: [alice.address] });
      const { killed, run } = programs([pay], () =>
        Layer.provide(Safe.signer(safe), signerOf(alice)),
      );
      const before = yield* paid;
      yield* killed("first");
      const second = yield* run("second");
      assert.deepStrictEqual(yield* run("first"), second);
      assert.strictEqual((yield* paid) - before, amount);
    }).pipe(Effect.provide(Layer.merge(TestBundler.layer(), SafeQueue.memory))),
  );

  it.effect("with fees that the program gives, the two are one transaction", () =>
    Effect.gen(function* () {
      const fields = { maxFeePerGas: 100n * gwei, maxPriorityFeePerGas: gwei };
      const { killed, run } = programs([pay], key);
      const before = yield* paid;
      yield* killed("first", { fields });
      const second = yield* run("second", { fields });
      yield* Anvil.mine(100);
      assert.deepStrictEqual(yield* run("first", { fields }), second);
      assert.strictEqual((yield* paid) - before, amount);
      const sent = yield* Eth.getTransactionByHash(second[0]!.transactionHash);
      assert(sent?.type === "eip1559");
      assert.strictEqual(sent.maxFeePerGas, fields.maxFeePerGas);
      assert.strictEqual(sent.maxPriorityFeePerGas, fields.maxPriorityFeePerGas);
    }).pipe(Effect.provide(TestBundler.layer())),
  );
});
