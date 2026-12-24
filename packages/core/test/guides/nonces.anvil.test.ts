import { assert } from "@effect/vitest";
import { Deferred, Effect, Exit, Layer, Result } from "effect";
import { FetchHttpClient } from "effect/http";
import { anvil as local } from "../../src/chains.ts";
import { Address, type Call, Signer, Transport, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { alice, Alice, keyOf } from "../signer/local/kit.ts";
import { afterwards, quickly } from "../tx/kit.ts";

// The programs of `guides/nonces`, run as the page has them. Only the node and the key differ:
// the node is the anvil of the test, and the key is the one anvil publishes for its first account.

/** The second account of the node: where the transfers go. */
const recipient = Effect.map(Eth.accounts(), ([, bob]) => bob!);

/** The nonces the receipts' transactions carry, lowest first. */
const noncesOf = (receipts: ReadonlyArray<{ readonly transactionHash: `0x${string}` }>) =>
  Effect.map(
    Effect.forEach(receipts, (receipt) => Eth.getTransactionByHash(receipt.transactionHash)),
    (sent) => sent.map((transaction) => transaction!.nonce!).sort((a, b) => a - b),
  );

const inARow = (first: number, length: number) =>
  Array.from({ length }, (_, index) => first + index);

anvil("guides/nonces", (it) => {
  it.effect("the payouts at once, from one key: their nonces in a row", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      // Who is paid, and how much in wei: the page's list, accounts of the node.
      const payouts = [
        { to: Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"), value: 10n ** 16n },
        {
          to: Address.makeUnsafe("0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC"),
          value: 2n * 10n ** 16n,
        },
        {
          to: Address.makeUnsafe("0x90F79bf6EB2c4f870365E785982E1f101E93b906"),
          value: 5n * 10n ** 15n,
        },
      ];
      const program = Effect.gen(function* () {
        // All at once, twenty at most.
        const receipts = yield* Effect.forEach(payouts, (payout) => Tx.send(payout), {
          concurrency: 20,
        });
        return receipts.map((receipt) => receipt.transactionHash);
      });
      const balances = Effect.forEach(payouts, ({ to }) => Eth.getBalance(to, "latest"));
      const before = yield* balances;
      const hashes = yield* program.pipe(requests.provide);
      assert.strictEqual(hashes.length, payouts.length);
      assert.deepStrictEqual(
        yield* balances,
        before.map((balance, index) => balance + payouts[index]!.value),
      );
      assert.deepStrictEqual(
        yield* noncesOf(hashes.map((transactionHash) => ({ transactionHash }))),
        inARow(0, payouts.length),
      );
      // Under the hood: the account's count is read once, and each transfer is sent once. The
      // signer reads it at "pending". A wait whose transaction is in no block yet reads it at
      // "latest", once per head: that depends on the pace of the node, and is not counted.
      const counts = requests.requests.filter(
        ({ method, params }) =>
          method === "eth_getTransactionCount" &&
          (params as ReadonlyArray<unknown>)[1] === "pending",
      );
      assert.lengthOf(counts, 1);
      assert.strictEqual(requests.count("eth_sendRawTransaction"), payouts.length);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("pipelined: sixteen on their way at once, and still twenty nonces in a row", () =>
    Effect.gen(function* () {
      const to = yield* recipient;
      const Bot = Signer.privateKey(keyOf(alice), {
        nonces: Signer.Nonces.pipelined({ inFlight: 16 }),
      });
      const receipts = yield* Effect.forEach(
        Array.from({ length: 20 }, () => ({ to, value: 1n })),
        (transfer) => Tx.send(transfer),
        { concurrency: 20 },
      ).pipe(Effect.provide(Bot));
      assert.deepStrictEqual(yield* noncesOf(receipts), inARow(0, 20));
    }).pipe(quickly),
  );

  it.effect("a refused transfer gives its nonce back: the next one takes it", () =>
    Effect.gen(function* () {
      const to = yield* recipient;
      // More ether than the account has: the node refuses the transaction.
      const tooMuch = { to, value: 10n ** 30n };
      const refused = yield* Effect.flip(Tx.submit(tooMuch, { fields: { gas: 21_000n } }));
      assert(refused._tag === "SignerError", refused._tag);
      assert.strictEqual(refused.reason, "InsufficientFunds");
      const receipt = yield* Tx.send({ to, value: 1n });
      assert.deepStrictEqual(yield* noncesOf([receipt]), [0]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a stuck transaction: sent again at its nonce with more fees, or cancelled", () =>
    Effect.gen(function* () {
      const to = yield* recipient;
      const me = alice.address;

      const twice = (fee?: bigint) => (fee === undefined ? undefined : fee * 2n);

      /** Twice the fees it went out with. */
      const raised = ({ maxFeePerGas, maxPriorityFeePerGas, gasPrice }: Tx.Fields): Tx.Fields => ({
        maxFeePerGas: twice(maxFeePerGas),
        maxPriorityFeePerGas: twice(maxPriorityFeePerGas),
        gasPrice: twice(gasPrice), // a transaction priced the old way has this one alone
      });

      /** The same call at the same nonce and gas, with twice the fees: it takes the place of the first. */
      const bump = (call: Call.Call<unknown, unknown>, sent: Tx.Fields) =>
        // `sent` has its gas with its nonce: see below
        Tx.submit(call, { fields: { ...sent, ...raised(sent) } });

      /** Nothing, sent to yourself at that nonce: the first transaction never runs. */
      const cancel = (me: Address.Address, sent: Tx.Fields) =>
        Tx.submit(
          { to: me },
          {
            fields: { nonce: sent.nonce, gas: 21_000n, ...raised(sent) },
          },
        );

      /** What the first transaction of a pending went out with. A wallet does not say: undefined. */
      const sentWith = (pending: Tx.Pending) =>
        pending._tag === "Transactions" ? pending.fields?.[0] : undefined;

      yield* Chain.automine(false);
      const transfer = { to, value: 1n };

      // The first transfer is stuck, and is sent again: with what `Tx.submit` gave, and no more.
      const first = yield* Tx.submit(transfer);
      const stuck = sentWith(first)!;
      const again = yield* bump(transfer, stuck);
      assert.deepStrictEqual(sentWith(again), {
        nonce: stuck.nonce,
        gas: stuck.gas,
        maxFeePerGas: stuck.maxFeePerGas! * 2n,
        maxPriorityFeePerGas: stuck.maxPriorityFeePerGas! * 2n,
      });

      // The second is stuck too, and is cancelled.
      const second = yield* Tx.submit(transfer);
      const next = sentWith(second)!;
      assert.strictEqual(next.nonce, stuck.nonce! + 1);
      const cancelled = yield* cancel(me, next);

      const balance = yield* Eth.getBalance(to, "latest");
      yield* Chain.mine(3);
      const [bumped] = yield* Tx.wait(again);
      const [nothing] = yield* Tx.wait(cancelled);
      // one transfer went through, not two
      assert.strictEqual(yield* Eth.getBalance(to, "latest"), balance + 1n);
      // a wait on the first gives the receipt of the same call, sent again
      assert.deepStrictEqual(yield* afterwards(Tx.wait(first)), [bumped!]);
      // a wait on what was cancelled fails, and names what took its place
      const gone = yield* Effect.flip(afterwards(Tx.wait(second)));
      assert.instanceOf(gone, Tx.Dropped);
      assert.deepStrictEqual(
        [gone.reason, gone.replacedBy],
        ["cancelled", nothing!.transactionHash],
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a nonce is missing: it is taken by nothing sent to yourself, then the call goes", () =>
    Effect.gen(function* () {
      const to = yield* recipient;
      const me = alice.address;

      /** Sends a call. A nonce that is missing below it is taken first, by nothing sent to yourself. */
      const pay = (me: Address.Address, call: Call.Call<unknown, unknown>) =>
        Tx.submit(call).pipe(
          Effect.catchTag("SignerError", (error) =>
            error.reason === "MissingNonce"
              ? Effect.andThen(
                  Tx.submit({ to: me }, { fields: { nonce: error.nonce } }),
                  Tx.submit(call),
                )
              : Effect.fail(error),
          ),
        );

      yield* Chain.automine(false);
      // a nonce set one too high: nothing is at 0
      const ahead = yield* Tx.submit({ to, value: 1n }, { fields: { nonce: 1 } });
      const pending = yield* pay(me, { to, value: 1n });
      yield* Chain.mine();
      const receipts = [...(yield* Tx.wait(ahead)), ...(yield* Tx.wait(pending))];
      assert.deepStrictEqual(yield* noncesOf(receipts), [1, 2]);
      assert.strictEqual(yield* Eth.getTransactionCount(me, "latest"), 3);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("two processes on one key: both take the same nonce, and the node keeps one", () =>
    Effect.gen(function* () {
      const to = yield* recipient;
      const node = yield* AnvilNode.AnvilNode;
      // A process has a transport of its own, and so a counter of its own for the account.
      const other = yield* Layer.build(
        Transport.layer(local.pipe(Transport.http(node.httpUrl))).pipe(
          Layer.provide(FetchHttpClient.layer),
        ),
      );
      yield* Chain.automine(false);
      // Both have their nonce before either transaction reaches the node, as two processes
      // that start together do: the bytes are held until both are signed.
      const signed = yield* Deferred.make<void>();
      let held = 0;
      const together = Effect.provideService(Tx.Broadcast, {
        send: (raw) =>
          Effect.sync(() => ++held === 2 && Deferred.doneUnsafe(signed, Exit.void)).pipe(
            Effect.andThen(Deferred.await(signed)),
            Effect.andThen(Eth.sendRawTransaction(raw)),
          ),
      });
      const fees = { gas: 21_000n, maxFeePerGas: 20n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n };
      const outcomes = yield* Effect.all(
        [
          Effect.result(Tx.submit({ to, value: 1n }, { fields: fees })),
          Effect.result(Tx.submit({ to, value: 2n }, { fields: fees }).pipe(Effect.provide(other))),
        ],
        { concurrency: "unbounded" },
      ).pipe(together);
      const sent = outcomes.filter(Result.isSuccess).map(({ success }) => success);
      const refused = outcomes.filter(Result.isFailure).map(({ failure }) => failure);
      // one went through at nonce 0, and the node refused the other as a replacement of it
      assert.deepStrictEqual(
        sent.map((pending) => (pending as Tx.Transactions).nonces),
        [[0]],
      );
      assert.deepStrictEqual(
        refused.map((error) => error._tag === "SignerError" && error.reason),
        ["ReplacementUnderpriced"],
      );
      assert.match(refused[0]!.message, /underpriced/);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
