/**
 * A batch whose account lost its code before it was mined: the transaction succeeds and runs
 * nothing. The wait says that nobody was paid, and never says it of a batch that ran, or of a
 * transaction that is no batch.
 */
import { assert } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { KeyValueStore } from "effect/persistence";
import { Address, Delegation, type Hex, RpcError, Signer, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import * as Smart from "../erc4337/kit.ts";
import { anvil, hurriedAnvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { glamsterdam } from "../harness/glamsterdam.ts";
import { Alice, alice } from "../signer/local/kit.ts";
import { fees, quickly } from "../tx/kit.ts";
import { answering, Basic, Batching, deployed } from "./kit.ts";

/** Two accounts that nobody else pays. */
const paid = ["71", "72"].map((byte) => `0x${byte.repeat(20)}` as Address.Address);
const calls = paid.map((to) => ({ to, value: 1n }));
const held = Effect.forEach(paid, (account) => Eth.getBalance(account, "latest"));

/** A signer of the same key that does not batch revokes, once the batch has read the code. */
const revokedMeanwhile = (isBatch = () => true) => {
  let looks = 0;
  return answering(
    (ask) => (method, params) =>
      method === "eth_getCode" &&
      params[0].toLowerCase() === alice.address &&
      isBatch() &&
      looks++ === 0
        ? Effect.tap(ask(method, params), () =>
            Delegation.revoke.pipe(
              Effect.provide(Alice, { local: true }),
              Effect.provideService(Transport.Transport, Transport.Transport.of({ request: ask })),
              Effect.orDie,
            ),
          )
        : ask(method as never, params),
  );
};

const Kept = Layer.provide(Tx.Once.stored, KeyValueStore.layerMemory);

/** The account delegates, and a batch is submitted that will run nothing. */
const lost = Effect.gen(function* () {
  yield* deployed;
  yield* Delegation.set(Delegation.simple7702.address);
  const pending = yield* Tx.submit(calls, { batch: "atomic" }).pipe(revokedMeanwhile());
  return pending as Tx.Transactions;
});

/** The methods that read the state of the account at a block, and not at the latest. */
const looksAt = ({ requests }: ReturnType<typeof Counting.make>) =>
  requests
    .filter(({ method }) => method === "eth_getCode" || method === "eth_getTransactionCount")
    .filter(({ params }) => !["latest", "pending"].includes(String((params as Array<unknown>)[1])))
    .map(({ method }) => method)
    .sort();

for (const [when, options] of [
  ["", {}],
  [", since Glamsterdam", glamsterdam],
] as const) {
  anvil(
    `a batch of an account that lost its code${when}`,
    (it) => {
      it.effect.each([
        ["simple7702", Delegation.simple7702],
        ["ERC-7821", Basic],
      ] as const)("fails, and paid nobody: it can be sent again (%s)", ([, delegate]) =>
        Effect.gen(function* () {
          yield* deployed;
          yield* Delegation.set(delegate.address);
          const failed = yield* Effect.flip(
            Tx.send(calls, { batch: "atomic" }).pipe(revokedMeanwhile()),
          );
          assert(failed._tag === "TxReverted");
          assert.include(failed.message, `None of the calls ran: ${alice.address} had no code`);
          assert.strictEqual(failed.message, failed.undone);
          assert.strictEqual(failed.call, undefined);
          assert.deepStrictEqual(
            failed.receipts.map(({ status }) => status),
            ["success"],
          );
          assert.deepStrictEqual(yield* held, [0n, 0n]);
          yield* Tx.send(calls, { batch: "atomic" });
          assert.deepStrictEqual(yield* held, [1n, 1n]);
        }).pipe(Effect.provide(Alice.pipe(Delegation.batching(delegate))), quickly),
      );
    },
    options,
  );
}

anvil("what follows from a batch that ran nothing", (it) => {
  it.effect("frees the key it was sent under: the next Tx.sendOnce pays", () =>
    Effect.gen(function* () {
      yield* deployed;
      yield* Delegation.set(Delegation.simple7702.address);
      const pay = Tx.sendOnce(calls, { key: "invoice-7", batch: "atomic" });
      const before = yield* held;
      const failed = yield* Effect.flip(pay.pipe(revokedMeanwhile()));
      assert.strictEqual(failed._tag, "TxReverted");
      assert.deepStrictEqual(yield* held, before);
      const receipts = yield* pay;
      assert.deepStrictEqual(yield* pay, receipts);
      assert.deepStrictEqual(
        yield* held,
        before.map((balance) => balance + 1n),
      );
    }).pipe(Effect.provide(Batching), Effect.provide(Kept), quickly),
  );

  it.effect("fails the same after a reload", () =>
    Effect.gen(function* () {
      const kept = yield* Tx.fromJson(Tx.toJson(yield* lost));
      const failed = yield* Effect.flip(Tx.wait(Option.getOrThrow(kept)));
      assert(failed._tag === "TxReverted");
      assert.include(failed.message, "None of the calls ran");
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect.each(["eth_getCode", "eth_getTransactionCount"])(
    "is a success when the node does not answer %s",
    (refused) =>
      Effect.gen(function* () {
        const [receipt] = yield* Tx.wait(yield* lost).pipe(
          answering(
            (ask) => (method, params) =>
              method === refused
                ? Effect.fail(RpcError.fromWire({ code: -32000, message: "missing trie node" }))
                : ask(method as never, params),
          ),
        );
        assert.strictEqual(receipt!.status, "success");
      }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("is a success where gas is counted in another way, and nothing is asked", () =>
    Effect.gen(function* () {
      const pending = yield* lost;
      const counting = Counting.make();
      yield* Tx.wait(pending).pipe(
        counting.provide,
        answering(
          (ask) => (method, params) =>
            method === "eth_getTransactionReceipt"
              ? Effect.map(ask(method, params), (receipt: any) => ({
                  ...receipt,
                  gasUsed: `0x${(Number(receipt.gasUsed) + 170).toString(16)}`,
                }))
              : ask(method as never, params),
        ),
      );
      assert.deepStrictEqual(looksAt(counting), []);
    }).pipe(Effect.provide(Batching), quickly),
  );
});

hurriedAnvil("a list in several transactions, cut once its batch went out", (it) => {
  it.effect("says that the batch ran nothing, and not that it was paid", () =>
    Effect.gen(function* () {
      yield* deployed;
      yield* Delegation.set(Delegation.simple7702.address);
      const contract = { data: "0x00" } as const;
      let sent = 0;
      const cut = yield* Tx.send([contract, ...calls, contract]).pipe(
        // nobody answers after the second transaction, which has the two payments
        answering(
          (ask) => (method, params) =>
            sent === 2
              ? Smart.silence
              : Effect.tap(ask(method as never, params), () =>
                  Effect.sync(() => method === "eth_sendRawTransaction" && sent++),
                ),
        ),
        revokedMeanwhile(() => sent === 1),
        Effect.flip,
      );
      assert(cut._tag === "TxPartial");
      assert.deepStrictEqual([cut.sent.hashes.length, cut.failedAt], [2, 3]);
      const failed = yield* Effect.flip(Tx.wait(cut.sent));
      assert(failed._tag === "TxReverted");
      assert.include(failed.message, `None of the calls of ${cut.sent.hashes[1]} ran`);
      assert.deepStrictEqual(yield* held, [0n, 0n]);
    }).pipe(Effect.provide(Batching), quickly),
  );
});

anvil("a batch written by hand, from an account with no code", (it) => {
  it.effect("fails: a key that does not batch sent it, and nobody was paid", () =>
    Effect.gen(function* () {
      yield* deployed;
      const payments = calls.map((call) => ({ ...call, data: "0x" as const }));
      const data = yield* Delegation.simple7702.encode(payments);
      const failed = yield* Effect.flip(Tx.send({ to: alice.address, data }));
      assert(failed._tag === "TxReverted");
      assert.include(failed.message, "None of the calls ran");
      assert.deepStrictEqual(yield* held, [0n, 0n]);
    }).pipe(Effect.provide(Alice), quickly),
  );
});

anvil("a batch that ran", (it) => {
  it.effect("asks the node for nothing more", () =>
    Effect.gen(function* () {
      yield* deployed;
      const counting = Counting.make();
      yield* Tx.send(calls, { batch: "atomic" }).pipe(counting.provide);
      yield* Tx.send(calls, { batch: "atomic" }).pipe(counting.provide);
      assert.deepStrictEqual(yield* held, [2n, 2n]);
      assert.deepStrictEqual(looksAt(counting), []);
    }).pipe(Effect.provide(Batching), quickly),
  );

  // so much data that running it costs less than the least a transaction pays for it
  const long = paid.map((to) => ({ to, data: `0x${"11".repeat(5000)}` as Hex.Hex }));

  it.effect("is a success when its gas is the same as if it had not", () =>
    Effect.gen(function* () {
      yield* deployed;
      yield* Delegation.set(Delegation.simple7702.address);
      const counting = Counting.make();
      yield* Tx.send(long, { batch: "atomic" }).pipe(counting.provide);
      assert.deepStrictEqual(looksAt(counting), ["eth_getCode", "eth_getTransactionCount"]);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("is a success when the account lost its code after it, in the same block", () =>
    Effect.gen(function* () {
      yield* deployed;
      yield* Delegation.set(Delegation.simple7702.address);
      yield* Chain.automine(false);
      const fields = { ...fees, gas: 3_000_000n };
      const pending = yield* Tx.submit(long, { batch: "atomic", fields });
      const revoked = yield* Tx.submit({ to: Address.zero }, { fields }).pipe(
        Tx.delegate(Address.zero),
        Effect.provide(Alice, { local: true }),
      );
      yield* Anvil.mine(1);
      const counting = Counting.make();
      const [batch] = yield* Tx.wait(pending).pipe(counting.provide);
      const [change] = yield* Tx.wait(revoked);
      assert.strictEqual(batch!.blockNumber, change!.blockNumber);
      assert.strictEqual(yield* Eth.getCode(alice.address, "latest"), "0x");
      assert.deepStrictEqual(looksAt(counting), ["eth_getCode", "eth_getTransactionCount"]);
    }).pipe(Effect.provide(Batching), quickly),
  );
});

anvil("a transaction of the account to itself that is no batch", (it) => {
  it.effect("is a success: a note, sent or signed by hand", () =>
    Effect.gen(function* () {
      const note = { to: alice.address, data: "0x68656c6c6f" } as const;
      const counting = Counting.make();
      const sent = yield* Tx.send(note).pipe(counting.provide);
      const signed = yield* Signer.signTransaction(note);
      yield* Eth.sendRawTransaction(signed.raw);
      const [byHand] = yield* Tx.wait(Tx.fromSigned(signed)).pipe(counting.provide);
      assert.deepStrictEqual([sent.status, byHand!.status], ["success", "success"]);
      assert.deepStrictEqual(looksAt(counting), []);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
