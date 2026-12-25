import { assert } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Layer, Result } from "effect";
import { FetchHttpClient } from "effect/http";
import { anvil as local } from "../../src/chains.ts";
import { Address, type Call, RpcError, Signer, Transport, Tx } from "../../src/index.ts";
import { Eth, type Receipt } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { programs } from "../harness/page.ts";
import { alice, Alice, keyOf } from "../signer/local/kit.ts";
import { fees, quickly } from "../tx/kit.ts";

// The files of `guides/nonces`, taken from the page. And what the page says of one key with two
// senders, and of a nonce that is refused, stuck or missing.

interface Payout {
  readonly to: Address.Address;
  readonly value: bigint;
}

interface Guide {
  readonly payouts: ReadonlyArray<Payout>;
  readonly payAll: (
    payouts: ReadonlyArray<Payout>,
  ) => Effect.Effect<
    ReadonlyArray<string>,
    never,
    Signer.Signer | Signer.Sender | Call.Reader | Transport.Transport
  >;
  readonly raise: (
    lost: Tx.Lost,
  ) => Effect.Effect<Receipt.Receipt, Tx.Failure<never>, Signer.Sender | Transport.Transport>;
  readonly oneCount: Signer.Nonces;
}

/** Whom the page pays is for its reader to say. Here they are accounts of the node. */
const THREE = [
  "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
  "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
  "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
];
const filled = (code: string) => THREE.reduce((code, one) => code.replace("0x…", one), code);

/** The files of the page, `limit` in place of its five minutes. */
const guideWith = (limit: string) =>
  programs<Guide>(
    "guides/nonces",
    ["payouts.ts", "pay-all.ts", "raise.ts", "one-count.ts"],
    undefined,
    {},
    (code) => filled(code).replaceAll("5 minutes", limit),
  );
const guide = guideWith("5 minutes");

/** The hash at the end of a line of `payAll`. */
const hashIn = (line: string) => line.slice(line.lastIndexOf(" ") + 1) as `0x${string}`;

/** The nonces of transactions, lowest first. */
const noncesOf = (hashes: ReadonlyArray<`0x${string}`>) =>
  Effect.map(
    Effect.forEach(hashes, (hash) => Eth.getTransactionByHash(hash)),
    (sent) => sent.map((transaction) => transaction!.nonce!).sort((a, b) => a - b),
  );

const inARow = (first: number, length: number) =>
  Array.from({ length }, (_, index) => first + index);

/** An account that holds nothing, so that its balance is what it was paid. */
const nobody = Address.makeUnsafe("0x00000000000000000000000000000000000b0b00");
const held = Eth.getBalance(nobody, "latest");

/** A payment that is in no block when its time is over. The node mines nothing by itself. */
const hanging = (value: bigint) =>
  Effect.gen(function* () {
    const lost = yield* Effect.flip(Tx.send({ to: nobody, value }, { timeout: "1 second" }));
    assert(lost._tag === "TxLost", lost._tag);
    return lost;
  });
const hashOf = (lost: Tx.Lost) => (lost.pending as Tx.Transactions).hashes[0];

/** Runs an effect while the node mines a block, half a second later. */
const minedWhile = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const running = yield* Effect.forkChild(effect);
    yield* Effect.sleep("500 millis");
    yield* Chain.mine();
    return yield* Fiber.join(running);
  });

/** A second transport to the node of the test, as a second process has: it counts on its own. */
const another = Effect.gen(function* () {
  const node = yield* AnvilNode.AnvilNode;
  return yield* Layer.build(
    Transport.layer(local.pipe(Transport.http(node.httpUrl))).pipe(
      Layer.provide(FetchHttpClient.layer),
    ),
  );
});

/** Every field set, and the same for both: nothing of one is asked after the other was sent. */
const fields = { ...fees, gas: 21_000n };

/** Holds the bytes until two transactions are signed, as two that start together do. */
const together = Effect.gen(function* () {
  const signed = yield* Deferred.make<void>();
  let holding = 0;
  return Effect.provideService(Tx.Broadcast, {
    send: (raw) =>
      Effect.sync(() => ++holding === 2 && Deferred.doneUnsafe(signed, Exit.void)).pipe(
        Effect.andThen(Deferred.await(signed)),
        Effect.andThen(Eth.sendRawTransaction(raw)),
      ),
  });
});

anvil("guides/nonces", (it) => {
  it.effect("pay-all.ts: the payouts at once, from one key, their nonces in a row", () =>
    Effect.gen(function* () {
      const { payouts, payAll } = yield* guide;
      const requests = Counting.make();
      const balances = Effect.forEach(payouts, ({ to }) => Eth.getBalance(to, "latest"));
      const before = yield* balances;
      const lines = yield* payAll(payouts).pipe(requests.provide);
      lines.forEach((line, index) =>
        assert.match(line, new RegExp(`^${payouts[index]!.to} paid: 0x[0-9a-f]{64}$`)),
      );
      assert.deepStrictEqual(
        yield* balances,
        before.map((balance, index) => balance + payouts[index]!.value),
      );
      assert.deepStrictEqual(yield* noncesOf(lines.map(hashIn)), inARow(0, payouts.length));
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

  it.effect("pay-all.ts: one that is refused has its line, and stops none of the others", () =>
    Effect.gen(function* () {
      const { payouts, payAll } = yield* guide;
      // more ether than the account has
      const tooMuch = { to: nobody, value: 10n ** 30n };
      const lines = yield* payAll([payouts[0]!, tooMuch, ...payouts.slice(1)]);
      assert.match(lines[1]!, new RegExp(`^${nobody} SignerError: `));
      const paid = lines.filter((_, index) => index !== 1);
      paid.forEach((line) => assert.include(line, " paid: 0x"));
      // the one that was not sent leaves no hole
      assert.deepStrictEqual(yield* noncesOf(paid.map(hashIn)), inARow(0, payouts.length));
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a payment that hangs: a line for each, and raise.ts pays each one once", () =>
    Effect.gen(function* () {
      const { payAll, raise } = yield* guideWith("2 seconds");
      yield* Chain.automine(false);
      const two = [1n, 2n].map((value) => ({ to: nobody, value }));
      const lines = yield* payAll(two);
      lines.forEach((line) => assert.match(line, new RegExp(`^${nobody} TxLost: The time limit`)));

      const lost = yield* hanging(4n);
      const receipt = yield* minedWhile(raise(lost));
      // another transaction at the nonce it had, and one payment
      assert.notStrictEqual(receipt.transactionHash, hashOf(lost));
      assert.deepStrictEqual(yield* noncesOf([receipt.transactionHash]), [2]);
      assert.strictEqual(yield* held, 7n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("raise.ts: when the raise is refused, or comes too late, the first one is told", () =>
    Effect.gen(function* () {
      const { raise } = yield* guide;
      yield* Chain.automine(false);
      const refused = yield* hanging(4n);
      const first = yield* raise(refused).pipe(
        Effect.provideService(Tx.Broadcast, {
          send: () =>
            Effect.fail(
              RpcError.fromWire({ code: -32000, message: "replacement transaction underpriced" }),
            ),
        }),
        minedWhile,
      );
      assert.strictEqual(first.transactionHash, hashOf(refused));

      const late = yield* hanging(8n);
      yield* Chain.mine();
      assert.strictEqual((yield* raise(late)).transactionHash, hashOf(late));
      assert.strictEqual(yield* held, 12n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("pipelined: sixteen on their way at once, and still twenty nonces in a row", () =>
    Effect.gen(function* () {
      const { payAll } = yield* guide;
      const Bot = Signer.privateKey(keyOf(alice), {
        nonces: Signer.Nonces.pipelined({ inFlight: 16, gap: "fill" }),
      });
      const lines = yield* payAll(
        Array.from({ length: 20 }, () => ({ to: nobody, value: 1n })),
      ).pipe(Effect.provide(Bot));
      assert.deepStrictEqual(yield* noncesOf(lines.map(hashIn)), inARow(0, 20));
      assert.strictEqual(yield* held, 20n);
    }).pipe(quickly),
  );

  it.effect("a refused transfer gives its nonce back: the next one takes it", () =>
    Effect.gen(function* () {
      const tooMuch = { to: nobody, value: 10n ** 30n };
      const refused = yield* Effect.flip(Tx.submit(tooMuch, { fields: { gas: 21_000n } }));
      assert(refused._tag === "SignerError", refused._tag);
      assert.strictEqual(refused.reason._tag, "InsufficientFunds");
      const receipt = yield* Tx.send({ to: nobody, value: 1n });
      assert.deepStrictEqual(yield* noncesOf([receipt.transactionHash]), [0]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("two transports, two payments alike: both are told that they paid, and one did", () =>
    Effect.gen(function* () {
      const other = yield* another;
      const pay = Tx.send({ to: nobody, value: 7n }, { fields });
      const [one, two] = yield* Effect.all([pay, pay.pipe(Effect.provide(other))], {
        concurrency: "unbounded",
      }).pipe(yield* together);
      assert.deepStrictEqual([one.status, two.status], ["success", "success"]);
      assert.strictEqual(one.transactionHash, two.transactionHash);
      assert.strictEqual(yield* held, 7n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("two transports, two payments that differ: the second is refused", () =>
    Effect.gen(function* () {
      const other = yield* another;
      yield* Chain.automine(false);
      const outcomes = yield* Effect.all(
        [
          Effect.result(Tx.submit({ to: nobody, value: 1n }, { fields })),
          Effect.result(
            Tx.submit({ to: nobody, value: 2n }, { fields }).pipe(Effect.provide(other)),
          ),
        ],
        { concurrency: "unbounded" },
      ).pipe(yield* together);
      const sent = outcomes.filter(Result.isSuccess).map(({ success }) => success);
      const refused = outcomes.filter(Result.isFailure).map(({ failure }) => failure);
      assert.deepStrictEqual(
        sent.map((pending) => (pending as Tx.Transactions).nonces),
        [[0]],
      );
      assert.deepStrictEqual(
        refused.map((error) => error._tag === "SignerError" && error.reason._tag),
        ["ReplacementUnderpriced"],
      );
      assert.match(refused[0]!.message, /underpriced/);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("one-count.ts: two transports, and every payment is made", () =>
    Effect.gen(function* () {
      const { oneCount } = yield* guide;
      const Key = Signer.privateKey(keyOf(alice), { nonces: oneCount });
      // what the account sent before this process began is in the count of the node
      yield* Tx.send({ to: alice.address, value: 1n }).pipe(Effect.provide(Alice));
      // The second node is behind: it has heard of no transaction.
      const behind = Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            method === "eth_getTransactionCount"
              ? Effect.succeed("0x0")
              : inner.request(method, params),
        }),
      );
      const other = yield* another;
      const pay = Tx.send({ to: nobody, value: 7n }, { fields });
      const elsewhere = pay.pipe(behind, Effect.provide(other));
      const receipts = yield* Effect.all([pay, elsewhere, pay, elsewhere], {
        concurrency: "unbounded",
      }).pipe(Effect.provide(Key));
      const hashes = receipts.map((receipt) => receipt.transactionHash);
      assert.deepStrictEqual(yield* noncesOf(hashes), inARow(1, 4));
      assert.strictEqual(yield* held, 28n);

      // what is refused takes no nonce
      const tooMuch = Tx.submit({ to: nobody, value: 10n ** 30n }, { fields });
      yield* Effect.flip(tooMuch.pipe(Effect.provide(Key)));
      const next = yield* pay.pipe(Effect.provide(Key));
      assert.deepStrictEqual(yield* noncesOf([next.transactionHash]), [5]);
    }).pipe(quickly),
  );

  it.effect("a stuck transaction: sent again at its nonce with more fees, or cancelled", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const first = yield* Tx.submit({ to: nobody, value: 1n });
      const second = yield* Tx.submit({ to: nobody, value: 1n });
      const raised = yield* Tx.speedUp(first);
      const cancelled = yield* Tx.cancel(second);
      assert.deepStrictEqual([raised.nonces, cancelled.nonces], [[0], [1]]);

      yield* Chain.mine(3);
      const [receipt] = yield* Tx.wait(raised);
      assert.strictEqual(receipt?.transactionHash, raised.hashes[0]);
      const gone = yield* Effect.flip(Tx.wait(cancelled));
      assert.instanceOf(gone, Tx.Dropped);
      assert.strictEqual(gone.reason._tag, "Cancelled");
      // one transfer went through, not two
      assert.strictEqual(yield* held, 1n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a nonce is missing: it is taken by nothing sent to yourself, then the call goes", () =>
    Effect.gen(function* () {
      const me = alice.address;

      // the program of `reference/signer/nonces`, "A missing nonce"
      const pay = (me: Address.Address, call: Call.Call<unknown, unknown>) =>
        Tx.submit(call).pipe(
          Effect.catchReason("SignerError", "MissingNonce", ({ nonce }) =>
            Effect.andThen(Tx.submit({ to: me }, { fields: { nonce } }), Tx.submit(call)),
          ),
        );

      yield* Chain.automine(false);
      // a nonce set one too high: nothing is at 0
      const ahead = yield* Tx.submit({ to: nobody, value: 1n }, { fields: { nonce: 1 } });
      const pending = yield* pay(me, { to: nobody, value: 1n });
      yield* Chain.mine();
      const receipts = [...(yield* Tx.wait(ahead)), ...(yield* Tx.wait(pending))];
      assert.deepStrictEqual(
        yield* noncesOf(receipts.map((receipt) => receipt.transactionHash)),
        [1, 2],
      );
      assert.strictEqual(yield* Eth.getTransactionCount(me, "latest"), 3);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
