/**
 * What a wallet sent, when its account is a contract: a bundler sends it, in one transaction with the
 * operations of others. That transaction is a success when the call of the account reverted, and it has
 * the logs of everybody.
 */
import { assert } from "@effect/vitest";
import { Effect, Fiber, Layer } from "effect";
import { KeyValueStore } from "effect/persistence";
import { SmartAccount } from "../../src/erc4337.ts";
import { type Address, type Call, Fn, type Hash, type Hex, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";
import { InsufficientAllowance, InsufficientBalance, Token } from "../contract/definitions.ts";
import { bob, deployed, funded, giving, key, Mine, setup } from "../erc4337/kit.ts";
import { deploySimple, simple } from "../erc4337/simple.ts";
import { charging } from "../erc4337/sponsor.ts";
import * as TokenCode from "../fixtures/contracts/Token.ts";
import { anvil } from "../harness/anvil.ts";
import { automine, mine, mined } from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { gives, on } from "../signer/wallet/scripted.ts";
import { aheadOfTime, eventually, quickly } from "./kit.ts";

const ID = "0xba7c";

/** The wallet of an account, which answers with the transaction that its bundler sent. */
const walletOf = (account: Address.Address, receipt: Tx.Receipt, status = 200) =>
  Signer.wallet(
    on(31337, {
      eth_accounts: gives([account]),
      // before the account is deployed, or without EIP-5792
      eth_sendTransaction: gives(receipt.transactionHash),
      wallet_getCallsStatus: gives({
        version: "2.0.0",
        id: ID,
        chainId: "0x7a69",
        atomic: true,
        status,
        receipts: [
          {
            logs: [],
            status: status === 200 ? "0x1" : "0x0",
            blockHash: receipt.blockHash,
            blockNumber: `0x${receipt.blockNumber.toString(16)}`,
            gasUsed: "0x5208",
            transactionHash: receipt.transactionHash,
          },
        ],
      }),
    }).provider,
  );

const batchOf = (from: Address.Address): Tx.Handle => ({
  _tag: "Handle",
  kind: "eip5792",
  id: ID,
  from,
  chainId: 31337,
});

const hashOf = (from: Address.Address, hash: Hash.Hash): Tx.Transactions => ({
  _tag: "Transactions",
  hashes: [hash],
  from,
  chainId: 31337,
});

/** Sends a call from an account of the node. */
const sent = (from: Address.Address, call: Call.Write<unknown, unknown>) =>
  Effect.flatMap(Fn.encodeCall(call.data), (data) =>
    Eth.sendTransactionSync({ from, to: call.to, data }),
  );

/** A transaction that waits for its block. */
const waiting = (hash: Hash.Hash) =>
  Effect.map(Eth.getTransactionByHash(hash), (found) => {
    if (found === null || !("maxFeePerGas" in found)) return assert.fail("it does not wait");
    return found;
  });

const Kept = Tx.Once.stored.pipe(Layer.provide(KeyValueStore.layerMemory));

const Manual = TestBundler.layer({ manual: true });

anvil("A wallet whose account is a contract, in a bundle with others", (it) => {
  /** Two accounts that each gave some tokens, in one transaction. */
  const together = Effect.gen(function* () {
    const { token } = yield* setup;
    const send = Effect.gen(function* () {
      return yield* Tx.submit(giving(token, yield* funded));
    });
    const { from: carol } = yield* Effect.provide(send, Mine(1));
    const { from: alice } = yield* Effect.provide(send, Mine(0));
    const whole = yield* mined(yield* TestBundler.bundle);
    return { token, alice, carol, whole };
  });

  const givers = (token: Address.Address, { logs }: Tx.Receipt) =>
    logs
      .filter(({ address }) => address === token)
      .map(({ topics }) => `0x${topics[2]!.slice(26)}`);

  it.effect("a batch has the logs of its own operation, and none of those beside it", () =>
    Effect.gen(function* () {
      const { token, alice, carol, whole } = yield* together;
      for (const me of [alice, carol]) {
        const [receipt] = yield* Effect.provide(Tx.wait(batchOf(me)), walletOf(me, whole));
        assert.deepStrictEqual(givers(token, receipt!), [me, bob]);
        assert.strictEqual(receipt!.transactionHash, whole.transactionHash);
      }
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("so has one call, whose wallet answers with the hash of that transaction", () =>
    Effect.gen(function* () {
      const { token, alice, carol, whole } = yield* together;
      for (const me of [alice, carol]) {
        const pending = hashOf(me, whole.transactionHash);
        const [receipt] = yield* Effect.provide(Tx.wait(pending), walletOf(me, whole));
        assert.deepStrictEqual(givers(token, receipt!), [me, bob]);
      }
      // of a hash alone nobody knows whose it is
      const receipt = yield* Tx.wait(whole.transactionHash);
      assert.deepStrictEqual(givers(token, receipt), [carol, bob, alice, bob]);
    }).pipe(Effect.provide(Manual)),
  );

  /** A payment of alice that reverts, next to one of carol that is made. */
  const reverting = Effect.gen(function* () {
    const { token } = yield* setup;
    yield* deployed(0);
    const call = Token(token).transfer(bob, 1n);
    const send = Effect.gen(function* () {
      const me = yield* funded;
      yield* sent(bob, Token(token).mint(me, 1n));
      return (yield* Tx.submit(call)).from;
    });
    const carol = yield* Effect.provide(send, Mine(1));
    const alice = yield* Effect.provide(send, Mine(0));
    // she gives the token to somebody else before it runs
    yield* Anvil.impersonateAccount(alice);
    yield* sent(alice, Token(token).transfer(carol, 1n));
    yield* Anvil.stopImpersonatingAccount(alice);
    const whole = yield* mined(yield* TestBundler.bundle);
    assert.strictEqual(whole.status, "success");
    return { alice, carol, whole, call };
  });

  /** Why the payment of alice was not made. */
  const isNotMade = (error: { readonly _tag: string }) => {
    assert.instanceOf(error, Tx.Reverted);
    assert.instanceOf(error.reason, InsufficientBalance);
    assert.isTrue(Tx.isOutcome(error));
  };

  it.effect("a batch that reverted is one, and its wallet is not contradicted", () =>
    Effect.gen(function* () {
      const { alice, carol, whole, call } = yield* reverting;
      const waiting = Tx.wait(batchOf(alice), { calls: call });
      // the second wallet says that all went well
      for (const status of [500, 200]) {
        const said = walletOf(alice, whole, status);
        isNotMade(yield* Effect.flip(Effect.provide(waiting, said)));
      }
      const [paid] = yield* Effect.provide(Tx.wait(batchOf(carol)), walletOf(carol, whole));
      assert.strictEqual(paid!.status, "success");
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("one call that reverted is one, whatever became of the transaction it is in", () =>
    Effect.gen(function* () {
      const { alice, carol, whole, call } = yield* reverting;
      isNotMade(yield* Effect.flip(Effect.provide(Tx.send(call), walletOf(alice, whole))));
      const paid = yield* Effect.provide(Tx.send(call), walletOf(carol, whole));
      assert.strictEqual(paid.status, "success");
      // the same for a screen that does not wait
      const shown = Effect.fnUntraced(function* (me: Address.Address) {
        const pending = [hashOf(me, whole.transactionHash), batchOf(me)];
        const said = yield* Effect.forEach(pending, (one) => Tx.preconfirmed(one));
        return said.map(([one]) => [one!.status, one!.logs.length < whole.logs.length]);
      });
      for (const [me, status] of [
        [alice, "reverted"],
        [carol, "success"],
      ] as const) {
        const said = yield* Effect.provide(shown(me), walletOf(me, whole));
        assert.deepStrictEqual(said, [
          [status, true],
          [status, true],
        ]);
      }
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("one call that a paymaster undid says so, and with what", () =>
    Effect.gen(function* () {
      const simply = yield* deploySimple("0.7");
      const token = yield* deploy(TokenCode);
      const { paymaster, layer } = yield* charging(simply.entryPoint, token);
      const Sponsored = SmartAccount.sponsored(simple(simply)).pipe(
        Layer.provide([Signer.privateKey(key(0)), layer]),
      );
      const { mint, balanceOf } = Token(token);
      const alice = yield* Effect.provide(Signer.address, Sponsored);
      const call = mint(alice, 10n);
      // it runs, and the paymaster was approved nothing
      yield* Effect.provide(Tx.submit(call), Sponsored);
      const whole = yield* mined(yield* TestBundler.bundle);
      assert.strictEqual(yield* balanceOf(alice), 0n);
      const error = yield* Effect.flip(Effect.provide(Tx.send(call), walletOf(alice, whole)));
      if (error._tag !== "TxReverted") return assert.fail(error._tag);
      const due = new InsufficientAllowance({ spender: paymaster, allowance: 0n, needed: 1n });
      // no call is named: none of them reverted
      assert.isUndefined(error.call);
      assert.strictEqual(
        error.message,
        `The calls ran, and were undone: the paymaster could not take its due after them. It reverted: ${due.message}`,
      );
    }).pipe(Effect.provide(Manual)),
  );

  it.effect("a key of Tx.sendOnce is free again once its payment reverted", () =>
    Effect.gen(function* () {
      const { alice, whole, call } = yield* reverting;
      const pay = Tx.sendOnce(call, { key: "invoice" });
      yield* Effect.gen(function* () {
        isNotMade(yield* Effect.flip(Effect.provide(pay, walletOf(alice, whole))));
        const once = yield* Tx.Once;
        assert.isUndefined(yield* Effect.scoped(once.claim("invoice", "free")));
      }).pipe(Effect.provide(Kept));
    }).pipe(Effect.provide(Manual)),
  );
});

anvil("A wallet whose account is a contract, and more than one bundler", (it) => {
  const payment = (token: Address.Address) => Token(token).transfer(bob, 4n);

  /** The wallet of alice gave the hash of a transaction that waits, which has her payment. */
  const paying = Effect.gen(function* () {
    const { token } = yield* setup;
    yield* deployed(0);
    const me = yield* funded;
    yield* sent(bob, Token(token).mint(me, 10n));
    yield* Tx.submit(payment(token));
    yield* automine(false);
    const first = yield* TestBundler.bundle;
    const { from, input, maxFeePerGas, nonce, to } = yield* waiting(first);
    const more = maxFeePerGas! * 4n;
    /** The same operation in another transaction, which goes first. */
    const again = (by: { readonly from: Address.Address; readonly nonce?: number }) =>
      Eth.sendTransaction({
        ...by,
        to: to!,
        // who is paid for the gas
        data: input.replace(from.slice(2), bob.slice(2)) as Hex.Hex,
        maxFeePerGas: more,
        maxPriorityFeePerGas: more,
        gas: 3_000_000n,
      });
    let asked = 0;
    const wallet = Signer.wallet(
      on(31337, {
        eth_accounts: gives([me]),
        eth_sendTransaction: () => Effect.sync(() => (asked++, first)),
      }).provider,
    );
    const pay = Effect.flip(Tx.sendOnce(payment(token), { key: "invoice" })).pipe(
      Effect.provide(wallet),
      quickly,
    );
    const [requests, clock] = [Counting.make(), aheadOfTime()];
    const isPaying = yield* Effect.forkChild(pay.pipe(requests.provide, clock.provide));
    const looks = () => requests.count("eth_getTransactionCount");
    yield* eventually(() => looks() > 0);
    /** What the page says once it is over. The payment was made, and is not asked for again. */
    const told = Effect.gen(function* () {
      const error = yield* Fiber.join(isPaying);
      assert.strictEqual(yield* Token(token).balanceOf(bob), 4n);
      assert.instanceOf(error, Tx.Lost, String(error));
      yield* Effect.exit(Effect.timeout(pay, "300 millis"));
      assert.strictEqual(asked, 1);
      return error;
    });
    return { me, from, nonce, first, again, looks, clock, told };
  });

  it.effect("one that bundles anew: the payment is in its next transaction", () =>
    Effect.gen(function* () {
      const { again, clock, from, looks, nonce, told } = yield* paying;
      const next = yield* again({ from, nonce });
      yield* mine();
      const before = looks();
      yield* eventually(() => looks() > before);
      yield* clock.skip(11_000);
      yield* mine();
      const { message, reason } = yield* told;
      assert.deepStrictEqual(reason, { _tag: "NonceTaken", replacedBy: next, sameCalls: false });
      assert.include(message, "Look in the wallet before you sign again");
    }).pipe(Effect.provide([Layer.provideMerge(Mine(0), Manual), Kept])),
  );

  it.effect("another one was first: the transaction reverted, and the payment did not", () =>
    Effect.gen(function* () {
      const { again, first, told } = yield* paying;
      yield* again({ from: bob });
      yield* mine();
      assert.strictEqual((yield* mined(first)).status, "reverted");
      const { message, reason } = yield* told;
      assert.deepStrictEqual(reason, { _tag: "UnknownBatch" });
      assert.include(message, "look in the wallet before you sign again");
    }).pipe(Effect.provide([Layer.provideMerge(Mine(0), Manual), Kept])),
  );

  it.effect("nor did a batch in that transaction, whatever its wallet says of it", () =>
    Effect.gen(function* () {
      const { again, first, me, told } = yield* paying;
      yield* again({ from: bob });
      yield* mine();
      const whole = yield* mined(first);
      yield* told;
      for (const status of [500, 200]) {
        const waiting = Tx.wait(batchOf(me)).pipe(Effect.provide(walletOf(me, whole, status)));
        const error = yield* Effect.flip(waiting);
        assert.instanceOf(error, Tx.Lost, `${status}: ${error.message}`);
        assert.isFalse(Tx.isOutcome(error));
        assert.deepStrictEqual(error.reason, { _tag: "UnknownBatch" });
        assert.include(error.message, `${first} of its bundler reverted before it ran any call`);
        assert.deepStrictEqual(error.receipts, [whole]);
      }
    }).pipe(Effect.provide([Layer.provideMerge(Mine(0), Manual), Kept])),
  );
});
