import { assert } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Option } from "effect";
import {
  type Address,
  Call,
  Connection,
  Err,
  Fn,
  type Hash,
  type Hex,
  Revert,
  Signer,
  Tx,
  Wallets,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { ExceededMaxDeposit, Token, Vault } from "../contract/definitions.ts";
import { hurriedAnvil as anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { gives, wallet } from "../signer/wallet/scripted.ts";
import { listed } from "../wallets/app.ts";
import {
  aheadOfTime,
  aLook,
  ANVIL,
  CAP,
  eventually,
  fees,
  more,
  onceReplaced,
  quickly,
  scripted,
  setup,
  TEN_SECONDS,
} from "./kit.ts";

const isDone = (fiber: Fiber.Fiber<unknown, unknown>) => fiber.pollUnsafe() !== undefined;

/** A signer that runs several calls as one transaction, and gives a handle for it. */
const Batching = TestSigner.layer({ atomic: "supported" });

/**
 * An approval and a deposit, handed to the signer as one. With `held`, no block is mined until
 * the test mines one: the batch stays in the pool.
 */
const deposit = (assets: bigint, options?: Tx.SubmitOptions & { readonly held?: boolean }) =>
  Effect.gen(function* () {
    const { alice, token, vault } = yield* setup;
    if (options?.held) yield* Chain.automine(false);
    const pending = yield* Tx.submit(
      [
        { to: token, data: Token.approve(vault, assets) },
        { to: vault, data: Vault.deposit(assets, alice) },
      ],
      options,
    );
    assert.strictEqual(pending._tag, "Handle");
    return { alice, vault, pending: pending as Tx.Handle };
  });

anvil("Tx.wait: a handle", (it) => {
  it.effect("is pending, then included: the receipt of the one transaction", () =>
    Effect.gen(function* () {
      const { alice, vault, pending } = yield* deposit(40n, { held: true });
      const waiting = yield* Effect.forkChild(Tx.wait(pending));
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const receipts = yield* Fiber.join(waiting);
      assert.deepStrictEqual(
        receipts.map((receipt) => [receipt.transactionHash, receipt.status]),
        [[pending.id as Hash.Hash, "success"]],
      );
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
    }).pipe(Effect.provide(Batching), quickly),
  );

  // A wallet says a batch is in a moment after its block. On a chain that makes a block for a
  // transaction alone, as anvil does, no other one comes.
  it.effect("is heard of when no block comes after its own", () =>
    Effect.gen(function* () {
      const { pending } = yield* deposit(40n);
      const signer = yield* Signer.Sender;
      let asked = 0;
      const late = Signer.Sender.of({
        ...signer,
        // before any head, then at the one the chain is at: the wallet is not there yet
        status: (handle) =>
          asked++ < 2 ? Effect.succeed({ _tag: "Pending" }) : signer.status(handle),
      });
      const [receipt] = yield* Tx.wait(pending).pipe(Effect.provideService(Signer.Sender, late));
      assert.strictEqual(receipt?.status, "success");
      assert.strictEqual(asked, 3);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("its hashes are followed on the node for the depth", () =>
    Effect.gen(function* () {
      const { pending } = yield* deposit(40n);
      const waiting = yield* Effect.forkChild(Tx.wait(pending, { confirmations: 2 }));
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const [receipt] = yield* Fiber.join(waiting);
      assert.strictEqual((yield* Eth.blockNumber()) - receipt!.blockNumber + 1n, 2n);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("that reverted fails with TxReverted, which names no call", () =>
    Effect.gen(function* () {
      // its gas is set: nothing is estimated, and the batch is mined and reverts
      const { pending } = yield* deposit(CAP + 1n, { fields: { gas: 500_000n } });
      const error = yield* Tx.wait(pending).pipe(Effect.flip);
      assert.instanceOf(error, Tx.Reverted);
      assert.isUndefined(error.call);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => [receipt.transactionHash, receipt.status]),
        [[pending.id as Hash.Hash, "reverted"]],
      );
      assert.strictEqual(error.reason._tag, "RevertUnknown");
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("whose transaction the node forgot: lost, since nothing proves it is over", () =>
    Effect.gen(function* () {
      const { pending } = yield* deposit(40n, { held: true });
      yield* Chain.drop(pending.id as Hash.Hash);
      const error = yield* Tx.wait(pending).pipe(Effect.flip);
      assert.instanceOf(error, Tx.Lost);
      assert.isFalse(Tx.isOutcome(error));
      assert.deepStrictEqual([error.reason._tag, error.receipts], ["UnknownBatch", []]);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("needs the signer that gave it: another one does not know it", () =>
    Effect.gen(function* () {
      const { pending } = yield* deposit(40n);
      // It never will: the wait does not ask it again.
      const error = yield* Effect.flip(Tx.wait({ ...pending, kind: "eip5792" }));
      assert.instanceOf(error, Tx.Lost);
      assert.strictEqual(error.reason._tag, "UnknownBatch");
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("of a wallet, reverted: the reason is the error of the call that did", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const signed = Effect.provide(Signer.wallet(wallet.provider));
      const calls = [
        { to: token, data: Token.approve(vault, CAP + 1n) },
        { to: vault, data: Vault.deposit(CAP + 1n, alice) },
      ] as const;
      const pending = yield* Tx.submit(calls).pipe(signed);
      const error = yield* Tx.wait(pending, { errors: Err.of(calls) }).pipe(Effect.flip, signed);
      assert.instanceOf(error, Tx.Reverted);
      // The code the wallet runs a batch with reverts with what the call reverted with, as that
      // of MetaMask and of Ambire do. Which call it was, nobody says.
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.strictEqual(error.reason.max, CAP);
      assert.isUndefined(error.call);
    }).pipe(quickly),
  );

  it.effect("asked of a wallet that did not take it: not dropped, and it is mined after", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const taker = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const other = yield* TestWallet.make({ accounts: [alice], permitted: true });
      const through = (wallet: TestWallet.TestWallet) =>
        Effect.provide(Signer.wallet(wallet.provider));
      yield* Chain.automine(false);
      const calls = [
        { to: token, data: Token.approve(vault, 40n) },
        { to: vault, data: Vault.deposit(40n, alice) },
      ] as const;
      const pending = yield* Tx.submit(calls).pipe(through(taker));
      assert.strictEqual(pending._tag, "Handle");

      // The other wallet answers 5730. That is no word on the batch: the wait says so, and
      // does not say that the batch is over.
      const error = yield* Tx.wait(pending).pipe(Effect.flip, through(other));
      assert.instanceOf(error, Tx.Lost);
      assert.isFalse(Tx.isOutcome(error));
      assert.strictEqual(error.reason._tag, "UnknownBatch");
      assert(error.cause?._tag === "SignerError" && error.cause.cause?._tag === "RpcError");
      assert.strictEqual(error.cause.cause.code, 5730);
      assert.include(error.message, "may still be mined");

      // And it is: the wallet that took it says so, one block later.
      yield* Chain.mine();
      const receipts = yield* Tx.wait(pending).pipe(through(taker));
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success"],
      );
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
    }).pipe(quickly),
  );
});

const handle: Tx.Handle = {
  _tag: "Handle",
  kind: "eip5792",
  id: "0xb47c",
  from: `0x${"a1".repeat(20)}` as Address.Address,
  chainId: ANVIL,
};

anvil("Tx.wait: what a signer says of a handle", (it) => {
  it.effect("is asked first, then at every head, until it is no longer pending", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const mined = yield* Chain.transfer;
      let asked = 0;
      const signer = scripted({
        status: () =>
          Effect.sync(() =>
            ++asked < 4
              ? { _tag: "Pending" as const }
              : { _tag: "Included" as const, hashes: [mined.transactionHash] },
          ),
      });
      const waiting = yield* Effect.forkChild(
        Tx.wait(handle).pipe(signer.provide, requests.provide),
      );
      // once before any head, then once at the head the chain is at
      yield* eventually(() => asked === 2);
      yield* aLook;
      assert.strictEqual(asked, 2);
      // nothing was asked of the node but its chain and its heads: the wallet alone knows
      assert.deepStrictEqual(
        [...new Set(requests.requests.map((request) => request.method))],
        ["eth_chainId", "eth_getBlockByNumber"],
      );
      yield* Chain.mine();
      yield* eventually(() => asked === 3);
      yield* aLook;
      assert.strictEqual(asked, 3);
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), [mined]);
      assert.strictEqual(asked, 4);
      assert.strictEqual(requests.count("eth_getTransactionReceipt"), 1);
    }).pipe(quickly),
  );

  it.effect("dropped: what a signer proved on the chain, and what can be signed again", () =>
    Effect.gen(function* () {
      const signer = scripted({ status: () => Effect.succeed({ _tag: "Dropped" }) });
      const error = yield* onceReplaced(Effect.flip(Tx.wait(handle))).pipe(signer.provide);
      assert.instanceOf(error, Tx.Dropped);
      assert.isTrue(Tx.isOutcome(error));
      assert.deepStrictEqual(
        [error.reason._tag, error.transaction, error.receipts],
        ["Replaced", undefined, []],
      );
    }).pipe(quickly),
  );

  it.effect("reverted, and its transaction is a success: lost, with both sides of it", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const signer = scripted({
        status: () => Effect.succeed({ _tag: "Reverted", hashes: [mined.transactionHash] }),
      });
      const error = yield* Tx.wait(handle).pipe(Effect.flip, signer.provide);
      assert.instanceOf(error, Tx.Lost);
      assert.isFalse(Tx.isOutcome(error));
      assert.strictEqual(error.reason._tag, "UnknownBatch");
      assert.deepStrictEqual(error.receipts, [mined]);
      assert.include(error.message, "it says that the calls reverted");
      assert.include(
        error.message,
        `the transaction ${mined.transactionHash} it names is a success`,
      );
    }).pipe(quickly),
  );

  it.effect("included, with no transaction named, is asked again: a wallet lists them late", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      let asked = 0;
      const signer = scripted({
        status: () =>
          Effect.sync(() => ({
            _tag: "Included" as const,
            hashes: ++asked < 3 ? [] : [mined.transactionHash],
          })),
      });
      const waiting = yield* Effect.forkChild(Tx.wait(handle).pipe(signer.provide));
      // before any head, then at the head the chain is at
      yield* eventually(() => asked === 2);
      yield* aLook;
      assert.isUndefined(waiting.pollUnsafe());
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), [mined]);
      assert.strictEqual(asked, 3);
    }).pipe(quickly),
  );

  it.effect.each(["Included", "Reverted"] as const)(
    "%s, with none named three times in a row and for ten seconds: there is no receipt to give",
    (_tag) =>
      Effect.gen(function* () {
        let asked = 0;
        const signer = scripted({
          status: () => Effect.sync(() => (asked++, { _tag, hashes: [] })),
        });
        const clock = aheadOfTime();
        const waiting = yield* Effect.forkChild(
          Tx.wait(handle).pipe(signer.provide, clock.provide),
        );
        // once before any head, then three heads: ten seconds have not gone by
        yield* eventually(() => asked === 2);
        for (const times of [3, 4]) {
          yield* Chain.mine();
          yield* eventually(() => asked === times);
        }
        yield* aLook;
        assert.isUndefined(waiting.pollUnsafe());
        yield* clock.skip(TEN_SECONDS);
        yield* Chain.mine();
        const error = yield* Effect.flip(Fiber.join(waiting));
        assert.instanceOf(error, Signer.Error);
        assert.strictEqual(error.reason._tag, "Unknown");
        assert.include(error.message, "0xb47c");
        assert.strictEqual(asked, 5);
      }).pipe(quickly),
  );

  it.effect("the three times are in a row: a status that is pending again starts them over", () =>
    Effect.gen(function* () {
      // the first is the answer before any head
      const answers = ["Included", "Included", "Pending", "Included", "Included"];
      let asked = 0;
      const clock = aheadOfTime();
      const signer = scripted({
        status: () =>
          Effect.sync(() =>
            answers[asked++] === "Pending"
              ? { _tag: "Pending" as const }
              : { _tag: "Included" as const, hashes: [] },
          ),
      });
      const waiting = yield* Effect.forkChild(Tx.wait(handle).pipe(signer.provide, clock.provide));
      for (let look = 2; look <= 5; look++) {
        yield* eventually(() => asked === look);
        yield* aLook;
        assert.isUndefined(waiting.pollUnsafe());
        yield* clock.skip(TEN_SECONDS);
        yield* Chain.mine();
      }
      assert.instanceOf(yield* Effect.flip(Fiber.join(waiting)), Signer.Error);
      assert.strictEqual(asked, 6);
    }).pipe(quickly),
  );

  it.effect("is asked again at the next head when it cannot say: twice, then it answers", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const unreadable = new Signer.Error({
        reason: { _tag: "Unknown" },
        message: "It does not read",
      });
      let asked = 0;
      const signer = scripted({
        status: () =>
          Effect.suspend(() =>
            ++asked < 3
              ? Effect.fail(unreadable)
              : Effect.succeed({ _tag: "Included" as const, hashes: [mined.transactionHash] }),
          ),
      });
      const waiting = yield* Effect.forkChild(Tx.wait(handle).pipe(signer.provide));
      // before any head, then at the head the chain is at
      yield* eventually(() => asked === 2);
      yield* aLook;
      assert.isUndefined(waiting.pollUnsafe());
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), [mined]);
      assert.strictEqual(asked, 3);
    }).pipe(quickly),
  );

  it.effect("asked of the wallet that is connected, while the user is asked for another one", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const batch = { version: "2.0.0", id: handle.id, chainId: "0x7a69", atomic: true };
      let status: object = { ...batch, status: 100 };
      const refused = yield* Deferred.make<never, unknown>();
      const one = wallet({
        eth_requestAccounts: gives([mined.from]),
        eth_chainId: gives("0x7a69"),
        wallet_getCallsStatus: () => Effect.sync(() => status),
      });
      const two = wallet({ eth_requestAccounts: () => Deferred.await(refused) });
      yield* Effect.gen(function* () {
        yield* Connection.connect(listed("one", one));
        const waiting = yield* Effect.forkChild(Tx.wait(handle));
        const picking = yield* Effect.forkChild(
          Effect.exit(Connection.connect(listed("two", two))),
          { startImmediately: true },
        );
        // three heads without an answer would end the wait
        for (let block = 0; block < 5; block++) {
          const asked = one.requests.length;
          yield* Chain.mine();
          yield* eventually(() => one.requests.length > asked);
        }
        assert.strictEqual((yield* Connection.get)._tag, "Connecting");
        assert.isFalse(isDone(waiting));
        yield* Deferred.fail(refused, { code: 4001, message: "No" });
        yield* Fiber.join(picking);
        const { transactionHash, blockHash } = mined;
        const receipt = { transactionHash, blockHash, blockNumber: "0x1", gasUsed: "0x1" };
        status = { ...batch, status: 200, receipts: [{ ...receipt, status: "0x1", logs: [] }] };
        yield* Chain.mine();
        assert.deepStrictEqual(yield* Fiber.join(waiting), [mined]);
      }).pipe(
        Effect.provide(
          Signer.connected().pipe(
            Layer.provideMerge(Connection.layer()),
            Layer.provideMerge(Wallets.of([])),
          ),
        ),
      );
    }).pipe(quickly),
  );

  it.effect("its failure to say, three times and for a minute, is the failure of the wait", () =>
    Effect.gen(function* () {
      const down = new Signer.Error({
        reason: { _tag: "Disconnected" },
        message: "The wallet is gone",
      });
      let asked = 0;
      const signer = scripted({ status: () => Effect.suspend(() => (asked++, Effect.fail(down))) });
      const clock = aheadOfTime();
      const waiting = yield* Effect.forkChild(Tx.wait(handle).pipe(signer.provide, clock.provide));
      // four answers in a moment say little: a service that is restarted is away for longer
      yield* eventually(() => asked === 2);
      for (const times of [3, 4]) {
        yield* Chain.mine();
        yield* eventually(() => asked === times);
      }
      yield* aLook;
      assert.isUndefined(waiting.pollUnsafe());
      yield* clock.skip(60_000);
      yield* Chain.mine();
      assert.strictEqual(yield* Effect.flip(Fiber.join(waiting)), down);
      assert.strictEqual(asked, 5);
    }).pipe(quickly),
  );

  it.effect("the three failures are in a row: a status in between starts them over", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const down = new Signer.Error({ reason: { _tag: "Unknown" }, message: "No answer" });
      const answers = ["fail", "fail", "Pending", "fail", "fail", "Included"];
      let asked = 0;
      const signer = scripted({
        status: () =>
          Effect.suspend(() => {
            const answer = answers[asked++];
            if (answer === "fail") return Effect.fail(down);
            return Effect.succeed(
              answer === "Pending"
                ? { _tag: "Pending" as const }
                : { _tag: "Included" as const, hashes: [mined.transactionHash] },
            );
          }),
      });
      const clock = aheadOfTime();
      const waiting = yield* Effect.forkChild(Tx.wait(handle).pipe(signer.provide, clock.provide));
      for (let look = 2; look <= 5; look++) {
        yield* eventually(() => asked === look);
        yield* aLook;
        assert.isUndefined(waiting.pollUnsafe());
        yield* clock.skip(60_000);
        yield* Chain.mine();
      }
      assert.deepStrictEqual(yield* Fiber.join(waiting), [mined]);
      assert.strictEqual(asked, 6);
    }).pipe(quickly),
  );

  it.effect("a wallet that does not know the batch fails the wait at once", () =>
    Effect.gen(function* () {
      const unknown = new Signer.Error({ reason: { _tag: "UnknownBatch" }, message: "Not mine" });
      let asked = 0;
      const signer = scripted({
        status: () => Effect.suspend(() => (asked++, Effect.fail(unknown))),
      });
      const error = yield* Tx.wait(handle).pipe(Effect.flip, signer.provide);
      assert.instanceOf(error, Tx.Lost);
      assert.strictEqual(error.cause, unknown);
      // what is not known is absent
      assert.deepStrictEqual(error.reason, { _tag: "UnknownBatch" });
      assert.isFalse("transaction" in error);
      assert.strictEqual(asked, 1);
    }).pipe(quickly),
  );
});

anvil("Tx.wait: a transaction of a handle that lost its nonce", (it) => {
  /**
   * A bundler sent an operation in a transaction of its own, and another one took its nonce. The
   * signer names the first, until the test says otherwise.
   */
  const bundled = Effect.gen(function* () {
    const [bundler, bob] = (yield* Eth.accounts()) as [Address.Address, Address.Address];
    yield* Chain.automine(false);
    const request = { from: bundler, to: bob, value: 1n, nonce: 0, ...fees };
    const first = yield* Eth.sendTransaction(request);
    let named = [first];
    let asked = 0;
    const signer = scripted({
      status: () => Effect.sync(() => (asked++, { _tag: "Included" as const, hashes: named })),
    });
    const requests = Counting.make();
    const clock = aheadOfTime();
    const waiting = yield* Effect.forkChild(
      Tx.wait(handle).pipe(signer.provide, requests.provide, clock.provide, quickly),
    );
    yield* eventually(() => requests.count("eth_getTransactionCount") === 1);
    assert.strictEqual(asked, 1);
    // the bundler uses the nonce for something else
    const taker = yield* Eth.sendTransaction({ ...request, value: 2n, ...more });
    yield* Chain.mine();
    yield* eventually(() => requests.count("eth_getTransactionCount") === 2);
    yield* clock.skip(TEN_SECONDS);
    yield* Chain.mine();
    // that is no end for the calls: their signer is asked again
    yield* eventually(() => asked === 2);
    return {
      first,
      taker,
      waiting,
      clock,
      again: Eth.sendTransaction({ ...request, nonce: 1 }),
      name: (...hashes: ReadonlyArray<Hash.Hash>) => {
        named = [...hashes];
      },
      askedFor: (times: number) => eventually(() => asked === times),
    };
  });

  it.effect("the signer sent them again in another one: the receipt of that one", () =>
    Effect.gen(function* () {
      const { again, name, waiting } = yield* bundled;
      const second = yield* again;
      name(second);
      yield* Chain.mine();
      const receipts = yield* Fiber.join(waiting);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.transactionHash),
        [second],
      );
    }),
  );

  it.effect("the signer names it beside a new one: lost, with the receipt of the new one", () =>
    Effect.gen(function* () {
      const { again, name, waiting, clock, first } = yield* bundled;
      const second = yield* again;
      name(first, second);
      // the node forgot the first: two minutes, and three heads
      yield* Effect.repeat(Effect.all([Chain.mine(), aLook, clock.skip(60_000)]), {
        until: () => isDone(waiting),
      });
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Lost);
      assert.strictEqual(error.transaction, first);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.transactionHash),
        [second],
      );
    }),
  );

  it.effect("the signer goes on naming it: lost, and never dropped", () =>
    Effect.gen(function* () {
      const { askedFor, clock, first, taker, waiting } = yield* bundled;
      yield* Chain.mine();
      yield* askedFor(3);
      yield* aLook;
      assert.isUndefined(waiting.pollUnsafe());
      yield* clock.skip(TEN_SECONDS);
      yield* Chain.mine();
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Lost);
      assert.isFalse(Tx.isOutcome(error));
      assert.deepStrictEqual(
        [error.reason, error.transaction],
        [{ _tag: "NonceTaken", replacedBy: taker, sameCalls: false }, first],
      );
    }),
  );
});

anvil("Tx.wait: calls that share their transaction with those of others", (it) => {
  /** A transaction with two logs, of which the signer says the second is of these calls. */
  const shared = Effect.gen(function* () {
    const { alice, token, vault } = yield* setup;
    yield* Tx.send({ to: token, data: Token.approve(vault, 40n) });
    const receipt = yield* Tx.send({ to: vault, data: Vault.deposit(40n, alice) });
    assert.isAtLeast(receipt.logs.length, 2);
    return receipt;
  }).pipe(Effect.provide(TestSigner.layer()));
  const logs = { from: 1, to: 2 };

  it.effect("the receipt has the logs of these calls, and all else is as the node gives it", () =>
    Effect.gen(function* () {
      const receipt = yield* shared;
      const hashes = [receipt.transactionHash];
      const signer = scripted({
        status: () => Effect.succeed({ _tag: "Included", hashes, logs }),
      });
      assert.deepStrictEqual(yield* Tx.wait(handle).pipe(signer.provide), [
        { ...receipt, logs: [receipt.logs[1]!] },
      ]);
    }).pipe(quickly),
  );

  it.effect("so has the receipt of calls that reverted, in a transaction that did not", () =>
    Effect.gen(function* () {
      const receipt = yield* shared;
      const hashes = [receipt.transactionHash];
      const signer = scripted({
        status: () => Effect.succeed({ _tag: "Reverted", hashes, logs, call: 0, data: "0x" }),
      });
      const error = yield* Tx.wait(handle).pipe(Effect.flip, signer.provide);
      assert.instanceOf(error, Tx.Reverted);
      assert.deepStrictEqual(error.receipts, [{ ...receipt, logs: [receipt.logs[1]!] }]);
    }).pipe(quickly),
  );

  it.effect("a receipt the signer has read is not asked for again", () =>
    Effect.gen(function* () {
      const receipt = yield* shared;
      const hashes = [receipt.transactionHash];
      const requests = Counting.make();
      const signer = scripted({
        status: () => Effect.succeed({ _tag: "Included", hashes, receipts: [receipt], logs }),
      });
      assert.deepStrictEqual(yield* Tx.wait(handle).pipe(signer.provide, requests.provide), [
        { ...receipt, logs: [receipt.logs[1]!] },
      ]);
      assert.strictEqual(requests.count("eth_getTransactionReceipt"), 0);
    }).pipe(quickly),
  );

  it.effect("it is once the chain is deeper: a reorg may have put the calls in another block", () =>
    Effect.gen(function* () {
      const receipt = yield* shared;
      const hashes = [receipt.transactionHash];
      const requests = Counting.make();
      const taken = { ...receipt, blockHash: `0x${"ab".repeat(32)}` } as const;
      const signer = scripted({
        status: () => Effect.succeed({ _tag: "Included", hashes, receipts: [taken], logs }),
      });
      const waiting = yield* Effect.forkChild(
        Tx.wait(handle, { confirmations: 2 }).pipe(signer.provide, requests.provide),
      );
      yield* eventually(() => requests.count("eth_blockNumber") > 0);
      assert.strictEqual(requests.count("eth_getTransactionReceipt"), 0);
      yield* Chain.mine();
      // the wait goes on with what the node says then, and ends at the next look
      yield* eventually(() => requests.count("eth_getTransactionReceipt") > 0);
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), [
        { ...receipt, logs: [receipt.logs[1]!] },
      ]);
    }).pipe(quickly),
  );
});

anvil("Tx.wait: what a signer says of a revert", (it) => {
  /** Waits for a handle that reverted, as its signer says it: the failure, and what the node was asked. */
  const reverting = Effect.fnUntraced(function* <
    const Errors extends ReadonlyArray<new (value: any) => unknown>,
  >(said: Omit<Extract<Tx.Handle.Status, { readonly _tag: "Reverted" }>, "_tag">, errors: Errors) {
    const requests = Counting.make();
    const signer = scripted({ status: () => Effect.succeed({ _tag: "Reverted", ...said }) });
    const error = yield* Tx.wait(handle, { errors }).pipe(
      Effect.flip,
      signer.provide,
      requests.provide,
      quickly,
    );
    assert.instanceOf(error, Tx.Reverted);
    return { error, ranAgain: requests.count("eth_call") };
  });

  /** A deposit over the most the vault takes, mined as a transaction of its own: it reverted. */
  const mined = Effect.gen(function* () {
    const { alice, token, vault } = yield* setup;
    const calls = [
      { to: token, data: Token.approve(vault, CAP + 1n) },
      { to: vault, data: Vault.deposit(CAP + 1n, alice) },
    ] as const;
    const pending = yield* Tx.submit(calls[1], { fields: { gas: 500_000n } });
    const { hashes } = pending as Tx.Transactions;
    yield* Chain.mined(hashes[0]!);
    return { hashes, errors: Err.of(calls) };
  }).pipe(Effect.provide(TestSigner.layer()));

  /** `Panic(0x11)`, an overflow: nothing the calls above revert with. */
  const overflow: Hex.Hex = `0x4e487b71${"11".padStart(64, "0")}`;

  it.effect("the call and its data: both are given, and nothing is run again", () =>
    Effect.gen(function* () {
      const { hashes, errors } = yield* mined;
      const { error, ranAgain } = yield* reverting({ hashes, call: 1, data: overflow }, errors);
      assert.strictEqual(error.call, 1);
      // the signer's word, though the transaction run again would say something else
      assert.instanceOf(error.reason, Revert.Panic);
      assert.strictEqual(ranAgain, 0);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => [receipt.transactionHash, receipt.status]),
        [[hashes[0], "reverted"]],
      );
    }),
  );

  it.effect("the data alone: the reason, and no call", () =>
    Effect.gen(function* () {
      const { hashes, errors } = yield* mined;
      const { error, ranAgain } = yield* reverting({ hashes, data: overflow }, errors);
      assert.instanceOf(error.reason, Revert.Panic);
      assert.isFalse("call" in error);
      assert.strictEqual(ranAgain, 0);
    }),
  );

  it.effect("the call alone: the transaction is run again for the reason", () =>
    Effect.gen(function* () {
      const { hashes, errors } = yield* mined;
      const { error, ranAgain } = yield* reverting({ hashes, call: 0 }, errors);
      assert.strictEqual(error.call, 0);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.strictEqual(error.reason.max, CAP);
      // before its block, and after it
      assert.strictEqual(ranAgain, 2);
    }),
  );

  it.effect('"0x": a revert with no data, which is known. Nothing is run again', () =>
    Effect.gen(function* () {
      const { hashes, errors } = yield* mined;
      const { error, ranAgain } = yield* reverting({ hashes, call: 1, data: "0x" }, errors);
      assert.instanceOf(error.reason, Revert.Unknown);
      assert.strictEqual(error.reason.data, "0x");
      assert.strictEqual(ranAgain, 0);
    }),
  );

  it.effect("a transaction that succeeded may hold a call that did not: the receipt is given", () =>
    Effect.gen(function* () {
      const { transactionHash } = yield* Chain.transfer;
      const { error } = yield* reverting(
        { hashes: [transactionHash], call: 2, data: overflow },
        [],
      );
      assert.strictEqual(error.call, 2);
      assert.instanceOf(error.reason, Revert.Panic);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success"],
      );
    }),
  );
});

anvil("Tx.send: what a signer says of a revert", (it) => {
  // Two errors of one signature: each contract has its own class for it.
  class PausedHere extends Err.make("Paused") {}
  class PausedThere extends Err.make("Paused") {}
  const paused: Hex.Hex = "0x9e87fac8";
  const to = `0x${"9b".repeat(20)}` as Address.Address;
  const poke = [
    { to, data: Fn.nonpayable("poke", { errors: [PausedHere] })() },
    { to, data: Fn.nonpayable("poke", { errors: [PausedThere] })() },
  ] as const;
  /** A contract at `to`, which does nothing: a call is not sent where there is none. */
  const contract = Anvil.setCode(to, "0x00");

  it.effect("is read with the errors of the call it names first", () =>
    Effect.gen(function* () {
      yield* contract;
      const { transactionHash } = yield* Chain.transfer;
      const failingAt = (call: number) =>
        Tx.send(poke).pipe(
          Effect.flip,
          scripted({
            capabilities: () => Effect.succeed({ atomic: "supported", unattended: true, all: {} }),
            submit: () => Effect.succeed(handle),
            status: () =>
              Effect.succeed({ _tag: "Reverted", hashes: [transactionHash], call, data: paused }),
          }).provide,
          Effect.map((error) => {
            assert.instanceOf(error, Tx.Reverted);
            assert.strictEqual(error.call, call);
            // the call it names is in the message, and given as data
            assert.strictEqual(
              error.message,
              `The ${["first", "second"][call]} call, poke() at ${to}, reverted: Paused()`,
            );
            const asked = Option.getOrUndefined(Call.callOf(error));
            assert.deepStrictEqual([asked?.to, asked?.function], [to, "poke"]);
            return error.reason;
          }),
        );
      assert.instanceOf(yield* failingAt(0), PausedHere);
      assert.instanceOf(yield* failingAt(1), PausedThere);
    }).pipe(quickly),
  );

  /** What `Tx.send` fails with when each signature is a handle, and the one named reverts so. */
  const failing = Effect.fnUntraced(function* (
    calls: ReadonlyArray<(typeof poke)[number]>,
    atomic: "supported" | "unsupported",
    said: { readonly call?: number },
    at = 0,
  ) {
    yield* contract;
    const { transactionHash } = yield* Chain.transfer;
    const hashes = [transactionHash];
    let signed = 0;
    const signer = scripted({
      capabilities: () => Effect.succeed({ atomic, unattended: false, all: {} }),
      submit: () => Effect.sync(() => ({ ...handle, id: `${signed++}` })),
      status: ({ id }) =>
        Effect.succeed(
          id === `${at}`
            ? { _tag: "Reverted", hashes, data: paused, ...said }
            : { _tag: "Included", hashes },
        ),
    });
    const error = yield* Tx.send(calls).pipe(Effect.flip, signer.provide, quickly);
    assert.instanceOf(error, Tx.Reverted);
    return error;
  });

  it.effect("a call alone in its signature is the one that reverted, named or not", () =>
    Effect.gen(function* () {
      const one = yield* failing([poke[1]], "supported", {});
      // with no other beside it, it has no place to say
      assert.deepStrictEqual([one.call, one.message], [0, `poke() at ${to} reverted: Paused()`]);
      const third = yield* failing([poke[0], poke[0], poke[1]], "unsupported", {}, 2);
      assert.strictEqual(third.call, 2);
      assert.instanceOf(third.reason, PausedThere);
      // whatever the signer says of it
      assert.strictEqual((yield* failing(poke, "unsupported", { call: 1 }, 1)).call, 1);
    }),
  );

  it.effect("an index that is no call of the signature is not known", () =>
    Effect.gen(function* () {
      for (const call of [2, 99, -1, -2, 0.5, Number.NaN]) {
        const error = yield* failing(poke, "supported", { call });
        assert.isFalse("call" in error, `${call}`);
        // read as when nothing is said: with the errors of the calls, in their order
        assert.instanceOf(error.reason, PausedHere);
        assert.include(error.message, "A call reverted");
        assert.isTrue(Option.isNone(Call.callOf(error)));
      }
    }),
  );

  it.effect("its call is counted among all those sent, whatever the steps", () =>
    Effect.gen(function* () {
      yield* contract;
      const { transactionHash } = yield* Chain.transfer;
      let signed = 0;
      const signer = scripted({
        capabilities: () => Effect.succeed({ atomic: "unsupported", unattended: false, all: {} }),
        submit: () => Effect.sync(() => ({ ...handle, id: `${signed++}` })),
        status: ({ id }) =>
          Effect.succeed(
            id === "0"
              ? { _tag: "Included", hashes: [transactionHash] }
              : { _tag: "Reverted", hashes: [transactionHash], call: 0, data: paused },
          ),
      });
      const error = yield* Tx.send(poke).pipe(Effect.flip, signer.provide);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, PausedThere);
      assert.strictEqual(error.receipts.length, 2);
    }).pipe(quickly),
  );
});
