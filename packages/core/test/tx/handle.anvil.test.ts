import { assert } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer } from "effect";
import { Connection, Err, type Hash, Revert, Signer, Tx, Wallets } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { ExceededMaxDeposit, Token, Vault } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { gives, wallet } from "../signer/wallet/scripted.ts";
import { listed } from "../wallets/app.ts";
import { aLook, ANVIL, CAP, eventually, quickly, scripted, setup } from "./kit.ts";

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

  it.effect("that the signer gave up on fails with TxDropped", () =>
    Effect.gen(function* () {
      const { pending } = yield* deposit(40n, { held: true });
      yield* Chain.drop(pending.id as Hash.Hash);
      const error = yield* Tx.wait(pending).pipe(Effect.flip);
      assert.instanceOf(error, Tx.Dropped);
      assert.deepStrictEqual([error.transaction, error.receipts], [undefined, []]);
      assert.strictEqual(error.message, "The wallet gave up on the batch");
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("needs the signer that gave it: another one does not know it", () =>
    Effect.gen(function* () {
      const { pending } = yield* deposit(40n);
      const waiting = yield* Effect.forkChild(Tx.wait({ ...pending, kind: "eip5792" }));
      // It cannot say, which may pass: it is asked again at the next heads, three times in all.
      yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { until: () => isDone(waiting) });
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Signer.Error);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("of a wallet, reverted: the reason is the wallet's, an index and then the error", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const wallet = yield* TestWallet.make({ accounts: [alice] });
      const signed = Effect.provide(Signer.wallet(wallet.provider));
      const calls = [
        { to: token, data: Token.approve(vault, CAP + 1n) },
        { to: vault, data: Vault.deposit(CAP + 1n, alice) },
      ] as const;
      const pending = yield* Tx.submit(calls).pipe(signed);
      const error = yield* Tx.wait(pending, { errors: Err.of(calls) }).pipe(Effect.flip, signed);
      assert.instanceOf(error, Tx.Reverted);
      // The error of the vault is declared, and the reason is not it: the code the wallet runs
      // a batch with reverted, with the index of the call that failed and then with its error.
      assert.instanceOf(error.reason, Revert.Unknown);
      const { data } = error.reason;
      assert.strictEqual(BigInt(data.slice(0, 66)), 1n);
      const inner = Err.decode(Err.of(calls), `0x${data.slice(66)}`);
      assert.instanceOf(inner, ExceededMaxDeposit);
      assert.strictEqual(inner.max, CAP);
    }).pipe(quickly),
  );

  it.effect("asked of a wallet that did not take it: not dropped, and it is mined after", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const taker = yield* TestWallet.make({ accounts: [alice] });
      const other = yield* TestWallet.make({ accounts: [alice] });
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
      assert.instanceOf(error, Signer.Error);
      assert.strictEqual(error.reason, "UnknownBatch");
      assert.strictEqual(error.cause?._tag === "RpcError" && error.cause.code, 5730);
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

anvil("Tx.wait: what a signer says of a handle", (it) => {
  const handle: Tx.Handle = {
    _tag: "Handle",
    kind: "eip5792",
    id: "0xb47c",
    from: `0x${"a1".repeat(20)}`,
    chainId: ANVIL,
  } as Tx.Handle;

  it.effect("is asked first, then at every head, until it is no longer pending", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const mined = yield* Chain.transfer;
      let asked = 0;
      const signer = scripted({
        status: () =>
          Effect.sync(() =>
            ++asked < 4
              ? { _tag: "pending" as const }
              : { _tag: "included" as const, hashes: [mined.transactionHash] },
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

  it.effect("reverted, with no transaction named: a revert nothing explains", () =>
    Effect.gen(function* () {
      const signer = scripted({ status: () => Effect.succeed({ _tag: "reverted", hashes: [] }) });
      const error = yield* Tx.wait(handle).pipe(Effect.flip, signer.provide);
      assert.instanceOf(error, Tx.Reverted);
      assert.deepStrictEqual(
        [error.call, error.reason._tag, error.receipts],
        [undefined, "RevertUnknown", []],
      );
    }).pipe(quickly),
  );

  it.effect("reverted, with receipts that all succeeded: still a revert, with the receipts", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const signer = scripted({
        status: () => Effect.succeed({ _tag: "reverted", hashes: [mined.transactionHash] }),
      });
      const error = yield* Tx.wait(handle).pipe(Effect.flip, signer.provide);
      assert.instanceOf(error, Tx.Reverted);
      assert.deepStrictEqual(error.receipts, [mined]);
    }).pipe(quickly),
  );

  it.effect("included, with no transaction named, is asked again: a wallet lists them late", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      let asked = 0;
      const signer = scripted({
        status: () =>
          Effect.sync(() => ({
            _tag: "included" as const,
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

  it.effect("included, with none named at three heads in a row: there is no receipt to give", () =>
    Effect.gen(function* () {
      let asked = 0;
      const signer = scripted({
        status: () => Effect.sync(() => (asked++, { _tag: "included" as const, hashes: [] })),
      });
      const waiting = yield* Effect.forkChild(Tx.wait(handle).pipe(signer.provide));
      // The first answer came before any head, and is not one of the three.
      yield* eventually(() => asked === 2);
      yield* Chain.mine();
      yield* eventually(() => asked === 3);
      yield* aLook;
      assert.isUndefined(waiting.pollUnsafe());
      yield* Chain.mine();
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Signer.Error);
      assert.strictEqual(error.reason, "Unknown");
      assert.include(error.message, "0xb47c");
      assert.strictEqual(asked, 4);
    }).pipe(quickly),
  );

  it.effect("the three heads are in a row: a status that is pending again starts them over", () =>
    Effect.gen(function* () {
      // the first is the answer before any head
      const answers = ["included", "included", "included", "pending", "included", "included"];
      let asked = 0;
      const signer = scripted({
        status: () =>
          Effect.sync(() =>
            answers[asked++] === "pending"
              ? { _tag: "pending" as const }
              : { _tag: "included" as const, hashes: [] },
          ),
      });
      const waiting = yield* Effect.forkChild(Tx.wait(handle).pipe(signer.provide));
      for (let look = 2; look <= 6; look++) {
        yield* eventually(() => asked === look);
        yield* aLook;
        assert.isUndefined(waiting.pollUnsafe());
        yield* Chain.mine();
      }
      assert.instanceOf(yield* Effect.flip(Fiber.join(waiting)), Signer.Error);
      assert.strictEqual(asked, 7);
    }).pipe(quickly),
  );

  it.effect("is asked again at the next head when it cannot say: twice, then it answers", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const unreadable = new Signer.Error({ reason: "Unknown", message: "It does not read" });
      let asked = 0;
      const signer = scripted({
        status: () =>
          Effect.suspend(() =>
            ++asked < 3
              ? Effect.fail(unreadable)
              : Effect.succeed({ _tag: "included" as const, hashes: [mined.transactionHash] }),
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
        assert.strictEqual((yield* Connection.get).status, "connecting");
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

  it.effect("its failure to say, three times in a row, is the failure of the wait", () =>
    Effect.gen(function* () {
      const down = new Signer.Error({ reason: "Disconnected", message: "The wallet is gone" });
      let asked = 0;
      const signer = scripted({ status: () => Effect.suspend(() => (asked++, Effect.fail(down))) });
      const waiting = yield* Effect.forkChild(Tx.wait(handle).pipe(signer.provide));
      // the first answer is one of the three
      yield* eventually(() => asked === 2);
      yield* aLook;
      assert.isUndefined(waiting.pollUnsafe());
      yield* Chain.mine();
      assert.strictEqual(yield* Effect.flip(Fiber.join(waiting)), down);
      assert.strictEqual(asked, 3);
    }).pipe(quickly),
  );

  it.effect("the three failures are in a row: a status in between starts them over", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const down = new Signer.Error({ reason: "Unknown", message: "No answer" });
      const answers = ["fail", "fail", "pending", "fail", "fail", "included"];
      let asked = 0;
      const signer = scripted({
        status: () =>
          Effect.suspend(() => {
            const answer = answers[asked++];
            if (answer === "fail") return Effect.fail(down);
            return Effect.succeed(
              answer === "pending"
                ? { _tag: "pending" as const }
                : { _tag: "included" as const, hashes: [mined.transactionHash] },
            );
          }),
      });
      const waiting = yield* Effect.forkChild(Tx.wait(handle).pipe(signer.provide));
      for (let look = 2; look <= 5; look++) {
        yield* eventually(() => asked === look);
        yield* aLook;
        assert.isUndefined(waiting.pollUnsafe());
        yield* Chain.mine();
      }
      assert.deepStrictEqual(yield* Fiber.join(waiting), [mined]);
      assert.strictEqual(asked, 6);
    }).pipe(quickly),
  );

  it.effect("a wallet that does not know the batch fails the wait at once", () =>
    Effect.gen(function* () {
      const unknown = new Signer.Error({ reason: "UnknownBatch", message: "Not mine" });
      let asked = 0;
      const signer = scripted({
        status: () => Effect.suspend(() => (asked++, Effect.fail(unknown))),
      });
      assert.strictEqual(yield* Tx.wait(handle).pipe(Effect.flip, signer.provide), unknown);
      assert.strictEqual(asked, 1);
    }).pipe(quickly),
  );
});
