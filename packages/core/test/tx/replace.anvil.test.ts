import { assert } from "@effect/vitest";
import { Effect, Exit, Fiber, Option } from "effect";
import { type Hash, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestWallet } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { Alice, alice, bob, type Sent, transactions } from "../signer/local/kit.ts";
import { afterwards, aheadOfTime, aLook, eventually, quickly, TEN_SECONDS } from "./kit.ts";

const gwei = 10n ** 9n;

/** The hashes of a pending, by the place of their transaction: all that was sent at its nonce. */
const allOf = ({ hashes, others }: Tx.Transactions) =>
  hashes.map((hash, index) => [...(others?.[index] ?? []), hash]);

/** What waits in the pool, or is in a block, as the node has it. */
const seen = (hash: Hash.Hash) =>
  Effect.map(Eth.getTransactionByHash(hash), (transaction) => transaction as Sent | null);

/** What a program asked of the node, but for its chain. */
const asked = ({ requests }: ReturnType<typeof Counting.make>) =>
  requests.map(({ method }) => method).filter((method) => method !== "eth_chainId");

/** Alice pays bob, and no block is mined. */
const pays = (value: bigint) =>
  Effect.gen(function* () {
    yield* Chain.automine(false);
    const pending = yield* Tx.submit({ to: bob.address, value });
    assert(pending._tag === "Transactions");
    return pending;
  });

/** Several payments in a row, as one pending: what a signer that signs one by one gives for a list. */
const paysAll = (...values: ReadonlyArray<bigint>) =>
  Effect.gen(function* () {
    yield* Chain.automine(false);
    const pending = yield* Signer.Sender.use((sender) =>
      sender.submit({
        calls: values.map((value) => ({ to: bob.address, data: "0x", value })),
        atomic: false,
        from: alice.address,
        chainId: 31337,
      }),
    );
    assert(pending._tag === "Transactions");
    return pending;
  });

const balance = Eth.getBalance(bob.address, "latest");

/** A pending as an app has it after a reload. */
const reloaded = (pending: Tx.Transactions) => {
  const read = Option.getOrThrow(Effect.runSync(Tx.fromJson(Tx.toJson(pending))));
  assert(read._tag === "Transactions");
  assert.deepStrictEqual(read, pending);
  return read;
};

/** Puts bytes in the pool in the place of what it has. */
const back = (raw: string, ...instead: ReadonlyArray<Hash.Hash>) =>
  Effect.gen(function* () {
    yield* Effect.forEach(instead, (hash) => Effect.ignore(Anvil.dropTransaction(hash)));
    return yield* Eth.sendRawTransaction(raw as `0x${string}`);
  });

anvil("Tx.speedUp", (it) => {
  it.effect("sends the same transaction with more fees, at the same nonce", () =>
    Effect.gen(function* () {
      const first = yield* pays(5n);
      const [before] = yield* transactions(first);
      const next = yield* Tx.speedUp(first);
      const [after] = yield* transactions(next);
      const { nonce, to, value, input, gas } = after!;
      assert.deepStrictEqual(
        { nonce, to, value, input, gas },
        { nonce: before!.nonce, to: before!.to, value: 5n, input: before!.input, gas: before!.gas },
      );
      assert.isTrue(after!.maxFeePerGas! * 10n >= before!.maxFeePerGas! * 11n);
      assert.isTrue(after!.maxPriorityFeePerGas! * 10n >= before!.maxPriorityFeePerGas! * 11n);
      // the pending says it all
      assert.deepStrictEqual(next.others, [first.hashes]);
      assert.deepStrictEqual(next.nonces, first.nonces);
      assert.deepStrictEqual(next.contents, first.contents);
      assert.deepStrictEqual(next.calls, first.calls);
      assert.deepStrictEqual(next.fields, [
        {
          ...first.fields![0],
          maxFeePerGas: after!.maxFeePerGas,
          maxPriorityFeePerGas: after!.maxPriorityFeePerGas,
        },
      ]);
      // the first one left the pool: one payment is made
      const had = yield* balance;
      yield* Chain.mine(2);
      assert.strictEqual((yield* balance) - had, 5n);
      const [receipt] = yield* Tx.wait(next);
      assert.strictEqual(receipt?.transactionHash, next.hashes[0]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a nonce is missing below it: the wait of the first goes on, and one is paid", () => {
    // counted from the start: a signer keeps what it sent for one transport
    const requests = Counting.make();
    return Effect.gen(function* () {
      yield* Chain.automine(false);
      const nonce = Number(yield* Eth.getTransactionCount(alice.address, "latest"));
      const had = yield* balance;
      const first = yield* Tx.submit(
        { to: bob.address, value: 7n },
        { fields: { nonce: nonce + 1 } },
      );
      assert(first._tag === "Transactions");
      yield* Tx.speedUp(first);
      const clock = aheadOfTime();
      const counts = requests.count("eth_getTransactionCount");
      const waiting = yield* Effect.forkChild(
        Effect.exit(Tx.wait(first).pipe(quickly, clock.provide)),
      );
      /** Ten seconds and a block, so many times, and it looks at each, for as long as it goes on. */
      const blocks = Effect.fnUntraced(function* (many: number) {
        for (let block = 0; block < many && waiting.pollUnsafe() === undefined; block++) {
          const looks = requests.count("eth_getTransactionReceipt");
          yield* clock.skip(TEN_SECONDS);
          yield* Chain.mine();
          yield* eventually(
            () =>
              requests.count("eth_getTransactionReceipt") > looks ||
              waiting.pollUnsafe() !== undefined,
          );
        }
      });
      // it knows of the last block: one that comes before that is not a new one
      yield* eventually(() => requests.count("eth_getTransactionCount") > counts);
      yield* blocks(30);
      assert.isUndefined(waiting.pollUnsafe());
      yield* Tx.submit({ to: bob.address, value: 1n }, { fields: { nonce } });
      // what took its nonce is looked for once it is seen taken for ten seconds
      yield* blocks(30);
      assert.isTrue(Exit.isSuccess(yield* Fiber.join(waiting)));
      assert.strictEqual((yield* balance) - had, 8n);
    }).pipe(Effect.provide(Alice), requests.provide);
  });

  it.effect("asks for the fees, together, and nothing when they are given", () =>
    Effect.gen(function* () {
      const first = yield* pays(1n);
      const requests = Counting.make();
      const next = yield* Tx.speedUp(first).pipe(requests.provide);
      assert.sameMembers(asked(requests), [
        "eth_getBlockByNumber",
        "eth_maxPriorityFeePerGas",
        "eth_sendRawTransaction",
      ]);
      const given = Counting.make();
      const fees = { maxFeePerGas: 90n * gwei, maxPriorityFeePerGas: 5n * gwei };
      const last = yield* Tx.speedUp(next, { fees }).pipe(given.provide);
      assert.deepStrictEqual(asked(given), ["eth_sendRawTransaction"]);
      const [sent] = yield* transactions(last);
      assert.deepStrictEqual(
        [sent!.maxFeePerGas, sent!.maxPriorityFeePerGas],
        [90n * gwei, 5n * gwei],
      );
      assert.deepStrictEqual(last.others, [[...first.hashes, ...next.hashes]]);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("keeps what else was set: a gas price, a type, an access list", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const accessList = [{ address: bob.address, storageKeys: [] }];
      const fields = { gasPrice: 8n * gwei, type: "eip2930", accessList, gas: 40_000n } as const;
      const first = yield* Tx.submit({ to: bob.address, value: 1n }, { fields });
      const next = yield* Tx.speedUp(first);
      assert.deepStrictEqual(next.fields, [
        { ...fields, nonce: next.nonces![0], gasPrice: 9n * gwei + 1n },
      ]);
      const [sent] = yield* transactions(next);
      assert.deepStrictEqual([sent!.type, sent!.gas], ["eip2930", 40_000n]);
      // and a cancellation needs none of it, but the gas and the price
      const last = yield* Tx.cancel(next);
      const { gas, gasPrice, nonce } = last.fields![0]!;
      assert.deepStrictEqual(last.fields, [{ nonce, gas, gasPrice }]);
      assert.strictEqual(gas, 40_000n);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("mined in between: nothing is sent, and the wait says it at once", () =>
    Effect.gen(function* () {
      const first = yield* pays(1n);
      yield* Chain.mine();
      assert.strictEqual(yield* Tx.speedUp(first), first);
      const [receipt] = yield* Tx.wait(first);
      // known here from now on: the node is not even given a transaction
      assert.strictEqual(yield* Tx.cancel(first), first);
      assert.strictEqual(receipt?.transactionHash, first.hashes[0]);
      const pool = yield* Eth.getTransactionCount(alice.address, "pending");
      assert.strictEqual(pool, first.nonces![0]! + 1);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("over the limit: nothing is sent, and what was sent still stands", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const fields = { maxFeePerGas: 100n * gwei, maxPriorityFeePerGas: 10n * gwei };
      const first = yield* Tx.submit({ to: bob.address, value: 1n }, { fields });
      const requests = Counting.make();
      for (const how of [Tx.speedUp, Tx.cancel]) {
        const error = yield* Effect.flip(
          how(first, { maxGasPrice: 110n * gwei - 1n }).pipe(requests.provide),
        );
        assert(error._tag === "SignerError");
        assert.strictEqual(error.reason._tag, "ReplacementUnderpriced");
        assert.include(error.message, "110000000000 wei");
      }
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 0);
      // a tenth more is all that is needed: the limit is what is paid
      const next = yield* Tx.speedUp(first, { maxGasPrice: 110n * gwei });
      assert.strictEqual(next.fields![0]!.maxFeePerGas, 110n * gwei);
      yield* Chain.mine();
      const [receipt] = yield* Tx.wait(next);
      assert.strictEqual(receipt?.transactionHash, next.hashes[0]);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("Tx.cancel", (it) => {
  it.effect("sends nothing to the account itself, at the same nonce and with the same gas", () =>
    Effect.gen(function* () {
      const first = yield* pays(5n);
      const [before] = yield* transactions(first);
      const next = yield* Tx.cancel(first);
      // the pending is the payment's: its hash, and what it does
      assert.deepStrictEqual(next.hashes, first.hashes);
      assert.deepStrictEqual(next.contents, first.contents);
      const [[cancellation]] = next.others as [[Hash.Hash]];
      const { nonce, to, value, input, gas } = (yield* seen(cancellation))!;
      assert.deepStrictEqual(
        { nonce, to, value, input, gas },
        { nonce: before!.nonce, to: alice.address, value: 0n, input: "0x", gas: before!.gas },
      );
      const had = yield* balance;
      yield* Chain.mine(2);
      assert.strictEqual(yield* balance, had);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("sped up, it is the cancellation that goes again, and never the payment", () =>
    Effect.gen(function* () {
      const first = yield* pays(5n);
      const cancelled = yield* Tx.cancel(first);
      const next = yield* Tx.speedUp(reloaded(cancelled));
      assert.deepStrictEqual(next.hashes, first.hashes);
      assert.strictEqual(next.others![0]!.length, 2);
      const had = yield* balance;
      yield* Chain.mine();
      const error = yield* Effect.flip(Tx.wait(next));
      assert(error._tag === "TxDropped");
      assert.deepStrictEqual(
        [error.reason._tag, error.replacedBy],
        ["Cancelled", next.others![0]![1]],
      );
      assert.strictEqual(yield* balance, had);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a button that kept the pending of before cannot bring the payment back", () =>
    Effect.gen(function* () {
      const first = yield* pays(5n);
      const cancelled = yield* Tx.cancel(first);
      const fees = { maxFeePerGas: 500n * gwei, maxPriorityFeePerGas: 100n * gwei };
      assert.strictEqual(yield* Tx.speedUp(first, { fees }), first);
      assert.isNotNull(yield* seen(cancelled.others![0]![0]!));
      yield* Chain.mine();
      const error = yield* Effect.flip(afterwards(Tx.wait(first)));
      assert(error._tag === "TxDropped");
      assert.strictEqual(error.replacedBy, cancelled.others![0]![0]);
    }).pipe(Effect.provide(Alice)),
  );
});

/** What is in the pool in the end, and what the wait says of it. */
const mined = [
  "the first",
  "the raise",
  "the cancellation",
  "the raise, cancelled in vain",
] as const;

anvil("Tx.wait: one of several at a nonce", (it) => {
  /** A payment, its raise, its cancellation, and in the pool the one that is to be mined. */
  const raced = (which: (typeof mined)[number]) =>
    Effect.gen(function* () {
      const first = yield* pays(5n);
      const [paid] = first.hashes as [Hash.Hash];
      const raw = (yield* Eth.getRawTransactionByHash(paid))!;
      const raised = yield* Tx.speedUp(first);
      const [raise] = raised.hashes as [Hash.Hash];
      const raisedRaw = (yield* Eth.getRawTransactionByHash(raise))!;
      if (which === "the raise") return { first, last: raised, winner: raise };
      const last = yield* Tx.cancel(raised);
      const cancellation = last.others![0]!.at(-1)!;
      assert.deepStrictEqual(allOf(last), [[paid, cancellation, raise]]);
      if (which === "the first") yield* back(raw, cancellation);
      if (which === "the raise, cancelled in vain") yield* back(raisedRaw, cancellation);
      const winner =
        { "the first": paid, "the cancellation": cancellation }[which as string] ?? raise;
      return { first, last, winner };
    });

  const says = (which: (typeof mined)[number], winner: Hash.Hash, wait: ReturnType<typeof end>) =>
    Effect.gen(function* () {
      const said = yield* wait;
      if (which === "the cancellation") {
        assert.deepStrictEqual(said, { reason: { _tag: "Cancelled" }, replacedBy: winner });
      } else assert.deepStrictEqual(said, { paid: winner });
    });

  const end = (pending: Tx.Transactions) =>
    Tx.wait(pending).pipe(
      Effect.map((receipts) => ({ paid: receipts[0]?.transactionHash })),
      Effect.catchTag("TxDropped", ({ reason, replacedBy }) =>
        Effect.succeed({ reason, replacedBy }),
      ),
      quickly,
    );

  it.effect.each(mined)("%s, mined before the wait: said at the first head", (which) =>
    Effect.gen(function* () {
      const { last, winner } = yield* raced(which);
      yield* Chain.mine();
      const requests = Counting.make();
      yield* says(which, winner, end(reloaded(last)).pipe(requests.provide));
      // its hash was known: no block is searched
      assert.strictEqual(requests.count("eth_getTransactionCount") <= 1, true);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect.each(mined)("%s, mined during the wait", (which) =>
    Effect.gen(function* () {
      const { last, winner } = yield* raced(which);
      const requests = Counting.make();
      const waiting = yield* Effect.forkChild(end(last).pipe(requests.provide));
      yield* aLook;
      yield* aLook;
      // while the nonce is free, only the last hash is asked for
      assert.strictEqual(requests.count("eth_getTransactionByHash"), 0);
      assert.isUndefined(waiting.pollUnsafe());
      yield* Chain.mine();
      yield* says(which, winner, Fiber.join(waiting));
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a reorg after the wait: the cancellation goes again, and never the payment", () =>
    Effect.gen(function* () {
      const before = yield* balance;
      const first = yield* pays(5n);
      const last = yield* Tx.cancel(first);
      const cancellation = last.others![0]!.at(-1)!;
      yield* Chain.mine();
      const said = { reason: { _tag: "Cancelled" }, replacedBy: cancellation } as const;
      assert.deepStrictEqual(yield* end(last), said);
      // the node has neither any more
      yield* Chain.reorg(1);
      assert.isNull(yield* seen(cancellation));
      const clock = aheadOfTime();
      yield* clock.skip(TEN_SECONDS);
      const waiting = yield* Effect.forkChild(end(last).pipe(clock.provide));
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), {
        until: () => waiting.pollUnsafe() !== undefined,
        times: 60,
      });
      assert.deepStrictEqual(yield* Fiber.join(waiting), said);
      assert.strictEqual(yield* balance, before);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a reorg takes the cancellation back, and the payment is mined: it is paid", () =>
    Effect.gen(function* () {
      const first = yield* pays(5n);
      const [paid] = first.hashes as [Hash.Hash];
      const raw = (yield* Eth.getRawTransactionByHash(paid))!;
      const last = yield* Tx.cancel(first);
      yield* Chain.mine();
      // a wait of another program: the signer of this one would send the cancellation again
      const requests = Counting.make();
      const waiting = yield* Effect.forkChild(
        Tx.wait(last, { confirmations: 3 }).pipe(requests.provide, quickly),
      );
      yield* eventually(() => requests.count("eth_getTransactionByHash") > 0);
      yield* Chain.reorg(1);
      yield* Eth.sendRawTransaction(raw);
      yield* Chain.mine(3);
      const [receipt] = yield* Fiber.join(waiting);
      assert.strictEqual(receipt?.transactionHash, paid);
    }).pipe(Effect.provide(Alice)),
  );
});

anvil("Tx.speedUp and Tx.cancel of several transactions", (it) => {
  it.effect("each at its nonce, and the last one is cancelled first", () =>
    Effect.gen(function* () {
      const first = yield* paysAll(1n, 2n, 4n);
      const raised = yield* Tx.speedUp(first);
      assert.deepStrictEqual(
        raised.others,
        first.hashes.map((hash) => [hash]),
      );
      const sent = yield* transactions(raised);
      assert.deepStrictEqual(
        sent.map(({ nonce, value }) => [nonce, value]),
        first.nonces!.map((nonce, index) => [nonce, [1n, 2n, 4n][index]!]),
      );
      const order: Array<Hash.Hash> = [];
      const cancelled = yield* Tx.cancel(raised).pipe(
        Effect.provideService(Tx.Broadcast, {
          send: (raw) =>
            Effect.tap(Eth.sendRawTransaction(raw), (hash) => Effect.sync(() => order.push(hash))),
        }),
      );
      assert.deepStrictEqual(
        order.toReversed(),
        cancelled.others!.map((others) => others[1]!),
      );
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("what is mined of a list is left alone, and is not signed again", () =>
    Effect.gen(function* () {
      const first = yield* paysAll(1n, 2n);
      const [, two] = yield* Effect.forEach(first.hashes, (hash) =>
        Effect.map(Eth.getRawTransactionByHash(hash), (raw) => raw!),
      );
      yield* Anvil.dropTransaction(first.hashes[1]!);
      yield* Chain.mine();
      yield* Eth.sendRawTransaction(two!);
      const requests = Counting.make();
      const next = yield* Tx.cancel(first).pipe(requests.provide);
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 1);
      assert.deepStrictEqual(next.others![0], []);
      yield* Chain.mine();
      const error = yield* Effect.flip(Tx.wait(next));
      assert(error._tag === "TxDropped");
      // the first payment was made: its receipt is there
      assert.deepStrictEqual(
        [error.reason._tag, error.transaction, error.receipts.map((one) => one.transactionHash)],
        ["Cancelled", first.hashes[1], [first.hashes[0]]],
      );
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("Tx.speedUp and Tx.cancel of what a wallet sent", (it) => {
  const refused = (error: unknown, says: string) => {
    assert.instanceOf(error, Tx.Unsupported);
    assert.strictEqual(error.reason._tag, "Replacement");
    assert.include(error.message, says);
  };

  it.effect("a hash, or a batch: only the wallet can", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const wallet = yield* TestWallet.make({ accounts: [alice.address], permitted: true });
      const layer = Signer.wallet(wallet.provider);
      const hash = yield* Tx.submit({ to: bob.address, value: 1n }).pipe(Effect.provide(layer));
      const batch: Tx.Handle = {
        _tag: "Handle",
        kind: "eip5792",
        id: "0x01",
        from: alice.address,
        chainId: 31337,
      };
      const cases = [
        [hash, "does not hold the call that was sent"],
        [batch, "it has no nonce that this program can take"],
      ] as const;
      for (const [pending, says] of cases) {
        for (const how of [Tx.speedUp, Tx.cancel]) {
          refused(yield* Effect.flip(how(pending).pipe(Effect.provide(layer))), says);
          refused(yield* Effect.flip(how(pending).pipe(Effect.provide(Alice))), says);
        }
      }
    }),
  );

  it.effect("what a key sent, with a wallet in context: a wallet may take another nonce", () =>
    Effect.gen(function* () {
      const pending = yield* pays(1n).pipe(Effect.provide(Alice));
      const wallet = yield* TestWallet.make({ accounts: [alice.address], permitted: true });
      const layer = Signer.wallet(wallet.provider);
      refused(
        yield* Effect.flip(Tx.speedUp(pending).pipe(Effect.provide(layer))),
        "speed it up or cancel it in the wallet",
      );
      assert.strictEqual(
        yield* Eth.getTransactionCount(alice.address, "pending"),
        pending.nonces![0]! + 1,
      );
    }),
  );
});
