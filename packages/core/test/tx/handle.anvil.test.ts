import { assert } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { type Address, Err, Fn, type Hash, type Hex, Revert, Signer, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { ExceededMaxDeposit, Token, Vault } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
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
        status: () => Effect.succeed({ _tag: "included", hashes, logs }),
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
        status: () => Effect.succeed({ _tag: "reverted", hashes, logs, call: 0, data: "0x" }),
      });
      const error = yield* Tx.wait(handle).pipe(Effect.flip, signer.provide);
      assert.instanceOf(error, Tx.Reverted);
      assert.deepStrictEqual(error.receipts, [{ ...receipt, logs: [receipt.logs[1]!] }]);
    }).pipe(quickly),
  );
});

anvil("Tx.wait: what a signer says of a revert", (it) => {
  /** Waits for a handle that reverted, as its signer says it: the failure, and what the node was asked. */
  const reverting = Effect.fnUntraced(function* <
    const Errors extends ReadonlyArray<new (value: any) => unknown>,
  >(said: Omit<Extract<Tx.Handle.Status, { readonly _tag: "reverted" }>, "_tag">, errors: Errors) {
    const requests = Counting.make();
    const signer = scripted({ status: () => Effect.succeed({ _tag: "reverted", ...said }) });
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
      assert.strictEqual(ranAgain, 1);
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
  class PausedHere extends Err.make("Paused", {}) {}
  class PausedThere extends Err.make("Paused", {}) {}
  const paused: Hex.Hex = "0x9e87fac8";
  const to = `0x${"9b".repeat(20)}` as Address.Address;
  const poke = [
    { to, data: Fn.nonpayable()("poke", { inputs: [], errors: [PausedHere] })() },
    { to, data: Fn.nonpayable()("poke", { inputs: [], errors: [PausedThere] })() },
  ] as const;

  it.effect("is read with the errors of the call it names first", () =>
    Effect.gen(function* () {
      const { transactionHash } = yield* Chain.transfer;
      const failingAt = (call: number) =>
        Tx.send(poke).pipe(
          Effect.flip,
          scripted({
            capabilities: () => Effect.succeed({ atomic: "supported", unattended: true, all: {} }),
            submit: () => Effect.succeed(handle),
            status: () =>
              Effect.succeed({ _tag: "reverted", hashes: [transactionHash], call, data: paused }),
          }).provide,
          Effect.map((error) => {
            assert.instanceOf(error, Tx.Reverted);
            assert.strictEqual(error.call, call);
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
    const { transactionHash } = yield* Chain.transfer;
    const hashes = [transactionHash];
    let signed = 0;
    const signer = scripted({
      capabilities: () => Effect.succeed({ atomic, unattended: false, all: {} }),
      submit: () => Effect.sync(() => ({ ...handle, id: `${signed++}` })),
      status: ({ id }) =>
        Effect.succeed(
          id === `${at}`
            ? { _tag: "reverted", hashes, data: paused, ...said }
            : { _tag: "included", hashes },
        ),
    });
    const error = yield* Tx.send(calls).pipe(Effect.flip, signer.provide, quickly);
    assert.instanceOf(error, Tx.Reverted);
    return error;
  });

  it.effect("a call alone in its signature is the one that reverted, named or not", () =>
    Effect.gen(function* () {
      const one = yield* failing([poke[1]], "supported", {});
      assert.deepStrictEqual([one.call, one.message.startsWith("The call at index 0")], [0, true]);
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
      }
    }),
  );

  it.effect("its call is counted among all those sent, whatever the steps", () =>
    Effect.gen(function* () {
      const { transactionHash } = yield* Chain.transfer;
      let signed = 0;
      const signer = scripted({
        capabilities: () => Effect.succeed({ atomic: "unsupported", unattended: false, all: {} }),
        submit: () => Effect.sync(() => ({ ...handle, id: `${signed++}` })),
        status: ({ id }) =>
          Effect.succeed(
            id === "0"
              ? { _tag: "included", hashes: [transactionHash] }
              : { _tag: "reverted", hashes: [transactionHash], call: 0, data: paused },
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
