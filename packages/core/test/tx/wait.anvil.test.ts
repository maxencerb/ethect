import { assert } from "@effect/vitest";
import { Effect, Fiber, Option } from "effect";
import { Block, Call, Err, Hash, Hex, Revert, Signer, Transport, Tx } from "../../src/index.ts";
import { contentOf } from "../../src/internal/content.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner, TestWallet } from "../../src/testing.ts";
import { ExceededMaxDeposit, Token, Vault } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { Alice } from "../signer/local/kit.ts";
import {
  afterwards,
  aheadOfTime,
  aLook,
  ANVIL,
  CAP,
  eventually,
  fees,
  more,
  quickly,
  scripted,
  sendNow,
  setup,
  TEN_SECONDS,
  TWO_MINUTES,
} from "./kit.ts";

/** A wait that runs beside the test. */
const beside = <A, E, R>(wait: Effect.Effect<A, E, R>) => Effect.forkChild(wait.pipe(quickly));

const isDone = (fiber: Fiber.Fiber<unknown, unknown>) => fiber.pollUnsafe() !== undefined;

/** Starts a wait, lets two minutes go by at once, then as many heads as it takes. */
const givenUp = <A, E>(wait: Effect.Effect<A, E, Transport.Transport>) =>
  Effect.gen(function* () {
    const requests = Counting.make();
    const clock = aheadOfTime();
    const waiting = yield* beside(wait.pipe(requests.provide, clock.provide));
    // the two minutes count from when the wait began: it has, once it has looked
    yield* eventually(() => requests.count("eth_getTransactionByHash") > 0);
    yield* clock.skip(TWO_MINUTES);
    yield* Effect.repeat(Effect.andThen(Chain.mine(), aLook), { until: () => isDone(waiting) });
    return yield* Effect.flip(Fiber.join(waiting));
  });

/** The first two accounts of the node. */
const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** A transfer that stays in the pool until a block is mined. */
const pendingTransfer = Effect.gen(function* () {
  const { alice, bob } = yield* users;
  yield* Chain.automine(false);
  const nonce = yield* Eth.getTransactionCount(alice, "pending");
  const request = { from: alice, to: bob, value: 1n, nonce, ...fees };
  return { alice, bob, nonce, request, hash: yield* Eth.sendTransaction(request) };
});

anvil("Tx.wait: a transaction hash", (it) => {
  it.effect("waits for a transaction that is in the pool to be in a block", () =>
    Effect.gen(function* () {
      const { hash } = yield* pendingTransfer;
      const waiting = yield* beside(Tx.wait(hash));
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const receipt = yield* Fiber.join(waiting);
      assert.deepStrictEqual(receipt, yield* Eth.getTransactionReceipt(hash));
      assert.strictEqual(receipt.status, "success");
    }),
  );

  it.effect("confirmations: 3 waits for the head to be two blocks past it", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const waiting = yield* beside(Tx.wait(mined.transactionHash, { confirmations: 3 }));
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      assert.deepStrictEqual(yield* Fiber.join(waiting), mined);
      assert.strictEqual((yield* Eth.blockNumber()) - mined.blockNumber + 1n, 3n);
    }),
  );

  for (const [tag, behind] of [
    ["safe", 32],
    ["finalized", 64],
  ] as const) {
    it.effect(`confirmations: "${tag}" waits for that block to reach it`, () =>
      Effect.gen(function* () {
        const mined = yield* Chain.transfer;
        const waiting = yield* beside(Tx.wait(mined.transactionHash, { confirmations: tag }));
        // anvil's block of that tag is this many blocks behind its head
        yield* Chain.mine(behind - 1);
        yield* aLook;
        const reached = yield* Eth.getBlockByNumber(tag, false);
        assert.strictEqual(reached?.number, mined.blockNumber - 1n);
        assert.isFalse(isDone(waiting));
        yield* Chain.mine();
        assert.deepStrictEqual(yield* Fiber.join(waiting), mined);
      }),
    );
  }

  it.effect("needs no signer, and gives one receipt", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      // no `Signer` is provided anywhere in this test
      const receipt = yield* Tx.wait(mined.transactionHash, { confirmations: 1 }).pipe(quickly);
      assert.strictEqual(receipt.transactionHash, mined.transactionHash);
    }),
  );
});

anvil("Tx.wait: a reorg", (it) => {
  it.effect("takes the receipt away, and the transaction is waited for again", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const waiting = yield* beside(Tx.wait(mined.transactionHash, { confirmations: 3 }));
      yield* aLook;
      // its block is replaced by one that does not hold it: it is neither mined nor pending
      const [raw] = yield* Chain.reorg(1);
      yield* aLook;
      assert.isNull(yield* Eth.getTransactionReceipt(mined.transactionHash));
      assert.isFalse(isDone(waiting));
      // the same transaction is mined again, a block later
      yield* Eth.sendRawTransaction(raw!);
      // in a block of its own first: `anvil_mine` right behind it could take it instead
      yield* Chain.mined(mined.transactionHash);
      yield* Chain.mine();
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const receipt = yield* Fiber.join(waiting);
      assert.strictEqual(receipt.transactionHash, mined.transactionHash);
      assert.strictEqual(receipt.blockNumber, mined.blockNumber + 1n);
      assert.notStrictEqual(receipt.blockHash, mined.blockHash);
      assert.strictEqual((yield* Eth.blockNumber()) - receipt.blockNumber + 1n, 3n);
    }),
  );

  it.effect("that keeps the transaction, in another block: the receipt is the new one", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const waiting = yield* beside(Tx.wait(mined.transactionHash, { confirmations: 2 }));
      yield* aLook;
      yield* Chain.reorg(1, { keep: true });
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      const receipt = yield* Fiber.join(waiting);
      assert.strictEqual(receipt.blockNumber, mined.blockNumber);
      assert.notStrictEqual(receipt.blockHash, mined.blockHash);
      assert.deepStrictEqual(receipt, yield* Eth.getTransactionReceipt(mined.transactionHash));
    }),
  );
});

anvil("Tx.wait: a transaction that is replaced", (it) => {
  /**
   * A wait on a transfer that is in the pool, and how many times it looked at the nonce of its
   * sender: once per head at which the transfer had no receipt.
   */
  const waitingOn = <A, E>(
    wait: (
      transfer: Effect.Success<typeof pendingTransfer>,
    ) => Effect.Effect<A, E, Transport.Transport>,
  ) =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const transfer = yield* pendingTransfer;
      const clock = aheadOfTime();
      const waiting = yield* beside(wait(transfer).pipe(requests.provide, clock.provide));
      const looked = (times: number) =>
        eventually(() => requests.count("eth_getTransactionCount") === times);
      yield* looked(1);
      /** The next head, ten seconds after the nonce was first seen taken. */
      const later = Effect.andThen(clock.skip(TEN_SECONDS), Chain.mine());
      return { ...transfer, requests, waiting, looked, later };
    });

  it.effect("follows a fee bump: the same call under another hash", () =>
    Effect.gen(function* () {
      const { hash, request, waiting, looked, later } = yield* waitingOn(({ hash }) =>
        Tx.wait(hash),
      );
      const bumped = yield* Eth.sendTransaction({ ...request, ...more });
      assert.notStrictEqual(bumped, hash);
      yield* Chain.mine();
      // its nonce is taken at one head: that may still be a receipt on its way
      yield* looked(2);
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* later;
      const receipt = yield* Fiber.join(waiting);
      assert.strictEqual(receipt.transactionHash, bumped);
      assert.strictEqual(receipt.status, "success");
    }),
  );

  it.effect("fails with TxDropped, cancelled, when what took its nonce does nothing", () =>
    Effect.gen(function* () {
      const { alice, hash, nonce, waiting, looked, later } = yield* waitingOn(({ hash }) =>
        Tx.wait(hash),
      );
      // a cancellation: nothing, to yourself, at the same nonce
      const cancel = yield* Eth.sendTransaction({
        from: alice,
        to: alice,
        value: 0n,
        nonce,
        ...more,
      });
      yield* Chain.mine();
      yield* looked(2);
      yield* later;
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.deepStrictEqual(
        [error.reason._tag, error.transaction, error.replacedBy, error.receipts],
        ["Cancelled", hash, cancel, []],
      );
      assert.strictEqual(
        error.message,
        `The transaction ${hash} was cancelled: ${cancel} took its nonce, and does nothing`,
      );
    }),
  );

  it.effect("with its nonce given and not what it carried: lost, whatever replaced it", () =>
    Effect.gen(function* () {
      const { request, requests, waiting, looked, later } = yield* waitingOn(
        ({ alice, hash, nonce }) =>
          Tx.wait({
            _tag: "Transactions",
            hashes: [hash],
            nonces: [nonce],
            from: alice,
            chainId: ANVIL,
          }),
      );
      // the same call with more fees: nothing says what the first one carried
      const bumped = yield* Eth.sendTransaction({ ...request, ...more });
      yield* Chain.mine();
      yield* looked(2);
      yield* later;
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual(error.reason, { _tag: "NonceTaken", replacedBy: bumped });
      // it might be of a type whose nonces are not the account's: the node would have it still
      assert.strictEqual(requests.count("eth_getTransactionByHash"), 1);
    }),
  );

  it.effect("replaced several blocks before the wait began: what took its nonce is found", () =>
    Effect.gen(function* () {
      const { alice, bob, hash, nonce, request } = yield* pendingTransfer;
      const bumped = yield* Eth.sendTransaction({ ...request, ...more });
      yield* Chain.mine(40);
      const pending: Tx.Transactions = {
        _tag: "Transactions",
        hashes: [hash],
        nonces: [nonce],
        contents: [contentOf({ to: bob, data: "0x", value: 1n })],
        from: alice,
        chainId: ANVIL,
      };
      // the same call: its receipt is the answer
      const [receipt] = yield* afterwards(Tx.wait(pending));
      assert.strictEqual(receipt?.transactionHash, bumped);
      // another one: dropped, and it is named
      const contents = [contentOf({ to: bob, data: "0x", value: 2n })];
      const error = yield* Effect.flip(afterwards(Tx.wait({ ...pending, contents })));
      assert.instanceOf(error, Tx.Dropped);
      assert.deepStrictEqual([error.reason._tag, error.replacedBy], ["Replaced", bumped]);
      // and with nothing kept but its hash, the node does not know it: nobody can say
      assert.isNull(yield* Eth.getTransactionByHash(hash));
    }),
  );

  it.effect("replaced in a block that is final: the first look says it", () =>
    Effect.gen(function* () {
      const { alice, bob, hash, nonce, request } = yield* pendingTransfer;
      const bumped = yield* Eth.sendTransaction({ ...request, ...more, value: 2n });
      yield* Chain.mine();
      const pending: Tx.Transactions = {
        _tag: "Transactions",
        hashes: [hash],
        nonces: [nonce],
        contents: [contentOf({ to: bob, data: "0x", value: 1n })],
        from: alice,
        chainId: ANVIL,
      };
      // no head comes in the hour, and no clock is moved: there is one look
      const requests = Counting.make();
      const look = Tx.wait(pending).pipe(
        requests.provide,
        Effect.provideService(Block.Interval, "1 hour"),
      );
      // the final block is 64 blocks behind the head: the one before it
      yield* Chain.mine(63);
      const waiting = yield* Effect.forkChild(look);
      yield* eventually(() => requests.count("eth_getTransactionCount") === 2);
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Fiber.interrupt(waiting);
      yield* Chain.mine(1);
      const error = yield* Effect.flip(look);
      assert.instanceOf(error, Tx.Dropped);
      assert.deepStrictEqual([error.reason._tag, error.replacedBy], ["Replaced", bumped]);
    }),
  );
});

anvil("Tx.wait: what a wallet sent, waited for after a reload", (it) => {
  /** What the app stored of a transfer its wallet sent, read back, and the request at its nonce. */
  const stored = Effect.gen(function* () {
    const { alice, bob } = yield* users;
    const wallet = yield* TestWallet.make({ accounts: [alice], permitted: true });
    yield* Chain.automine(false);
    const nonce = yield* Eth.getTransactionCount(alice, "pending");
    const pending = yield* Tx.submit({ to: bob, value: 1n }, { fields: fees }).pipe(
      Effect.provide(Signer.wallet(wallet.provider)),
    );
    const read = Option.getOrThrow(yield* Tx.fromJson(Tx.toJson(pending)));
    assert(read._tag === "Transactions");
    assert.deepStrictEqual(read, pending);
    return { alice, bob, pending: read, request: { from: alice, nonce, ...more } };
  });

  it.effect.each([
    ["sped up", 1n],
    ["replaced by another call", 2n],
  ] as const)(
    "%s in the wallet meanwhile: nobody knows, and the wallet is where to look",
    ([, value]) =>
      Effect.gen(function* () {
        const { bob, pending, request } = yield* stored;
        yield* Eth.sendTransaction({ ...request, to: bob, value });
        yield* Chain.mine(5);
        // the node forgot the hash, which is all a wallet said
        const error = yield* givenUp(Tx.wait(pending));
        assert.instanceOf(error, Tx.Lost);
        assert.isFalse(Tx.isOutcome(error));
        assert.deepStrictEqual(
          [error.reason._tag, error.transaction],
          ["UnknownTransaction", pending.hashes[0]],
        );
        assert.include(error.message, "look in the wallet before you sign again");
      }),
  );

  it.effect("mined meanwhile: its receipt", () =>
    Effect.gen(function* () {
      const { pending } = yield* stored;
      yield* Chain.mine(5);
      const [receipt] = yield* Tx.wait(pending).pipe(quickly);
      assert.strictEqual(receipt?.transactionHash, pending.hashes[0]);
    }),
  );
});

anvil("Tx.wait: a hash nobody knows", (it) => {
  const nobody = `0x${"5e".repeat(32)}` as Hash.Hash;

  it.effect("is given three heads and two minutes, then is TxLost", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const clock = aheadOfTime();
      const waiting = yield* beside(Tx.wait(nobody).pipe(requests.provide, clock.provide));
      /** The node is asked for the transaction at each head at which it has no receipt. */
      const looked = (times: number) =>
        eventually(() => requests.count("eth_getTransactionByHash") === times);
      yield* looked(1);
      yield* Chain.mine();
      yield* looked(2);
      yield* Chain.mine();
      // Three heads in a row. A wallet's own node may still be the only one that has it.
      yield* looked(3);
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* clock.skip(TWO_MINUTES - 5_000);
      yield* Chain.mine();
      yield* looked(4);
      yield* aLook;
      assert.isFalse(isDone(waiting));
      // Two minutes into the wait, and still unknown at the next head.
      yield* clock.skip(5_000);
      yield* Chain.mine();
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual(
        [error.reason._tag, error.transaction],
        ["UnknownTransaction", nobody],
      );
      assert.include(error.message, "look in the wallet before you sign again");
    }),
  );

  it.effect("two minutes are not enough either, before three heads in a row", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const clock = aheadOfTime();
      const waiting = yield* beside(Tx.wait(nobody).pipe(requests.provide, clock.provide));
      const looked = (times: number) =>
        eventually(() => requests.count("eth_getTransactionByHash") === times);
      yield* looked(1);
      yield* clock.skip(TWO_MINUTES);
      yield* Chain.mine();
      yield* looked(2);
      yield* aLook;
      assert.isFalse(isDone(waiting));
      yield* Chain.mine();
      assert.instanceOf(yield* Effect.flip(Fiber.join(waiting)), Tx.Lost);
    }),
  );

  it.effect("so is a transaction that left the pool before the wait began", () =>
    Effect.gen(function* () {
      const { hash } = yield* pendingTransfer;
      yield* Chain.drop(hash);
      const error = yield* givenUp(Tx.wait(hash));
      assert.instanceOf(error, Tx.Lost);
      assert.strictEqual(error.transaction, hash);
    }),
  );

  it.effect("holds the receipts of what was mined before it", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const mined = yield* Chain.transfer;
      const pending: Tx.Transactions = {
        _tag: "Transactions",
        hashes: [mined.transactionHash, nobody],
        from: alice,
        chainId: ANVIL,
      };
      const error = yield* givenUp(Tx.wait(pending));
      assert.instanceOf(error, Tx.Lost);
      assert.deepStrictEqual(error.receipts, [mined]);
    }),
  );
});

anvil("Tx.wait: a transaction that reverted", (it) => {
  /** A deposit over the cap, mined: its gas is set, so nothing is estimated and it is sent. */
  const overTheCap = Effect.gen(function* () {
    const { alice, token, vault } = yield* setup;
    yield* sendNow(alice, { to: token, data: Token.approve(vault, 1000n) });
    const call = { to: vault, data: Vault.deposit(CAP + 1n, alice) };
    const pending = yield* Tx.submit(call, { fields: { gas: 200_000n } });
    // this signer gives hashes: the node alone says where they stand
    return { alice, call, pending: pending as Tx.Transactions };
  }).pipe(Effect.provide(TestSigner.layer()));

  it.effect("with the errors of the call, fails with the typed reason and the receipt", () =>
    Effect.gen(function* () {
      const { alice, call, pending } = yield* overTheCap;
      const error = yield* Tx.wait(pending, { errors: Err.of([call]) }).pipe(Effect.flip, quickly);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 0);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.deepStrictEqual(
        [error.reason.receiver, error.reason.assets, error.reason.max],
        [alice, CAP + 1n, CAP],
      );
      assert.deepStrictEqual(
        error.receipts.map((receipt) => [receipt.transactionHash, receipt.status]),
        [[pending.hashes[0], "reverted"]],
      );
    }),
  );

  it.effect("given the calls after a reload: what Tx.send says, word for word", () =>
    Effect.gen(function* () {
      const { call, pending } = yield* overTheCap;
      const sent = yield* Tx.send(call, { fields: { gas: 200_000n } }).pipe(
        Effect.provide(TestSigner.layer()),
        Effect.flip,
        quickly,
      );
      const kept = Option.getOrThrow(yield* Tx.fromJson(Tx.toJson(pending)));
      const waits = [
        Effect.flip(Tx.wait(kept as Tx.Transactions, { calls: call })),
        Effect.flip(Tx.wait(kept as Tx.Transactions, { calls: [call] })),
        Effect.flip(Tx.wait(pending.hashes[0]!, { calls: call })),
      ];
      for (const error of yield* quickly(Effect.all(waits))) {
        assert.strictEqual(error.message, sent.message);
        assert(error._tag === "TxReverted" && sent._tag === "TxReverted");
        assert.deepStrictEqual([error.reason, error.call], [sent.reason, 0]);
        assert.deepStrictEqual(Call.callOf(error), Call.callOf(sent));
      }
    }),
  );

  it.effect("of a list, the calls name the one that reverted, when there is a hash for each", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const calls = [
        { to: token, data: Token.approve(vault, 1000n) },
        { to: vault, data: Vault.deposit(CAP + 1n, alice) },
      ] as const;
      const one = (call: (typeof calls)[number]) =>
        Tx.submit(call, { fields: { gas: 200_000n } }).pipe(Effect.provide(TestSigner.layer()));
      const first = yield* one(calls[0]);
      const second = yield* one(calls[1]);
      if (first._tag !== "Transactions" || second._tag !== "Transactions") return assert.fail();
      const { hashes, from, chainId } = second;
      const both: Tx.Transactions = {
        _tag: "Transactions",
        hashes: [...first.hashes, ...hashes],
        from,
        chainId,
      };
      const all = yield* Tx.wait(both, { calls }).pipe(Effect.flip, quickly);
      assert(all._tag === "TxReverted");
      assert.strictEqual(all.call, 1);
      assert.include(all.message, "deposit");
      // the second alone, with the calls of both: its error is read, and no wrong call is named
      const last = yield* Tx.wait(second, { calls }).pipe(Effect.flip, quickly);
      assert(last._tag === "TxReverted");
      assert.instanceOf(last.reason, ExceededMaxDeposit);
      assert.notInclude(last.message, "approve");
    }),
  );

  it.effect("the errors given beside the calls are read too", () =>
    Effect.gen(function* () {
      const { call, pending } = yield* overTheCap;
      const raw = { to: call.to, data: "0x" } as const;
      const error = yield* Tx.wait(pending, { calls: raw, errors: [ExceededMaxDeposit] }).pipe(
        Effect.flip,
        quickly,
      );
      assert(error._tag === "TxReverted");
      assert.instanceOf(error.reason, ExceededMaxDeposit);
    }),
  );

  it.effect("without errors, fails with a plain reason: the data nothing reads", () =>
    Effect.gen(function* () {
      const { pending } = yield* overTheCap;
      const error = yield* Tx.wait(pending).pipe(Effect.flip, quickly);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.reason._tag, "RevertUnknown");
      // ERC4626ExceededMaxDeposit(address,uint256,uint256)
      assert.strictEqual(
        error.reason._tag === "RevertUnknown" && error.reason.selector,
        "0x79012fb2",
      );
    }),
  );

  it.effect("a bare hash is no call of a list: the failure names no call", () =>
    Effect.gen(function* () {
      const { pending } = yield* overTheCap;
      const error = yield* Tx.wait(pending.hashes[0]!).pipe(Effect.flip, quickly);
      assert.instanceOf(error, Tx.Reverted);
      assert.isUndefined(error.call);
      assert.include(error.message, "A call reverted");
    }),
  );

  it.effect("for a reason the block before does not show: Tx.Unexplained, and what is likely", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      yield* sendNow(alice, { to: token, data: Token.approve(vault, 1000n) });
      yield* Chain.automine(false);
      // Two deposits in one block. The second is over the cap only because of the first, so it
      // does not revert when it is run again on the block before theirs.
      const pending = yield* Tx.submit(
        [
          { to: vault, data: Vault.deposit(CAP, alice) },
          { to: vault, data: Vault.deposit(1n, alice) },
        ],
        {
          fields: { gas: 200_000n },
        },
      );
      yield* Chain.mine();
      const error = yield* Tx.wait(pending).pipe(Effect.flip, quickly);
      assert.instanceOf(error, Tx.Reverted);
      assert.strictEqual(error.call, 1);
      assert.instanceOf(error.reason, Tx.Unexplained);
      // no errors are given to the wait: it is read as a plain revert
      const { likely } = error.reason;
      assert.instanceOf(likely, Revert.Unknown);
      assert.strictEqual(likely.selector, "0x79012fb2");
      assert.deepStrictEqual(
        error.receipts.map((receipt) => receipt.status),
        ["success", "reverted"],
      );
    }).pipe(Effect.provide(TestSigner.layer({ unattended: true }))),
  );
});

anvil("Tx.wait: what was submitted", (it) => {
  it.effect("on another chain than the transport's is refused, and nothing is asked of it", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const mined = yield* Chain.transfer;
      // read back from storage, in a program that is on another chain than it was sent on
      const stored: Tx.Transactions = {
        _tag: "Transactions",
        hashes: [mined.transactionHash],
        from: mined.from,
        chainId: 8453,
      };
      const error = yield* Tx.wait(stored).pipe(Effect.flip, requests.provide, quickly);
      assert.instanceOf(error, Transport.UnknownChain);
      assert.strictEqual(error.chainId, 8453);
      assert.strictEqual(
        error.message,
        "What was submitted is on chain 8453, and the transport in context is on chain 31337: wait for it under Transport.on(8453), or with the transport of that chain",
      );
      assert.deepStrictEqual(
        requests.requests.map((request) => request.method),
        ["eth_chainId"],
      );
      // the same hash alone says no chain: it is waited for where the program is
      assert.deepStrictEqual(yield* Tx.wait(mined.transactionHash).pipe(quickly), mined);
    }),
  );

  it.effect("a handle of another chain is refused before its signer is asked", () =>
    Effect.gen(function* () {
      const signer = scripted({});
      const handle: Tx.Handle = {
        _tag: "Handle",
        kind: "eip5792",
        id: "0xb47c",
        from: signer.account,
        chainId: 1,
      };
      // a signer that was asked where it stands would die: it has no status
      const error = yield* Tx.wait(handle).pipe(Effect.flip, signer.provide, quickly);
      assert.instanceOf(error, Transport.UnknownChain);
      assert.strictEqual(error.chainId, 1);
    }),
  );

  it.effect("gives one receipt per hash, in their order, also after a round trip as JSON", () =>
    Effect.gen(function* () {
      const { alice, bob, token } = yield* setup;
      const submitted = yield* Tx.submit([
        { to: token, data: Token.transfer(bob, 1n) },
        { to: token, data: Token.transfer(bob, 2n) },
      ]);
      const stored: Tx.Pending = Option.getOrThrow(yield* Tx.fromJson(Tx.toJson(submitted)));
      const receipts = yield* Tx.wait(stored).pipe(quickly);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.transactionHash),
        (submitted as Tx.Transactions).hashes,
      );
      assert.strictEqual(yield* Token(token).balanceOf(bob), 3n);
      assert.strictEqual(receipts[0]?.from, alice);
    }).pipe(Effect.provide(TestSigner.layer({ unattended: true }))),
  );
});

anvil("Tx.wait: a transaction that went to a private relay", (it) => {
  /** Sent where the node does not see it, ten minutes and four heads ago. */
  const unseen = Effect.fnUntraced(function* (requests: ReturnType<typeof Counting.make>) {
    const { bob } = yield* users;
    const signed: Array<Hex.Hex> = [];
    const hidden = Effect.provideService(Tx.Broadcast, {
      send: (raw) => {
        signed.push(raw);
        return Effect.map(Effect.orDie(Hex.toBytes(raw)), Hash.keccak256);
      },
    });
    const pending = yield* Tx.submit({ to: bob, value: 1n }).pipe(hidden, Effect.provide(Alice));
    assert(pending._tag === "Transactions");
    const clock = aheadOfTime();
    const before = requests.count("eth_getTransactionCount");
    const waiting = yield* beside(Tx.wait(pending).pipe(clock.provide));
    const looked = (times: number) =>
      eventually(() => requests.count("eth_getTransactionCount") === before + times);
    yield* looked(1);
    yield* clock.skip(TWO_MINUTES);
    for (const times of [2, 3, 4, 5]) {
      yield* Chain.mine();
      yield* looked(times);
      yield* clock.skip(TWO_MINUTES);
    }
    yield* aLook;
    assert.isFalse(isDone(waiting));
    // the broadcast took it: the node is not asked for what it does not see
    assert.strictEqual(requests.count("eth_getTransactionByHash"), 0);
    return { pending, raw: signed[0]!, waiting, clock, looked };
  });

  it.effect("is waited for while its nonce is free, and its block gives its receipt", () => {
    const requests = Counting.make();
    return Effect.gen(function* () {
      const { pending, raw, waiting } = yield* unseen(requests);
      yield* Eth.sendRawTransaction(raw);
      yield* Chain.mine();
      const [receipt] = yield* Fiber.join(waiting);
      assert.strictEqual(receipt?.transactionHash, pending.hashes[0]);
      // one transport around the send and the wait: the signer is known by it
    }).pipe(requests.provide);
  });

  it.effect("is over once another call takes its nonce", () => {
    const requests = Counting.make();
    return Effect.gen(function* () {
      const { pending, waiting, clock, looked } = yield* unseen(requests);
      const { from } = pending;
      const other = yield* Eth.sendTransaction({ from, to: from, value: 0n, nonce: 0 });
      yield* Chain.mined(other);
      yield* looked(6);
      yield* clock.skip(TEN_SECONDS);
      yield* Chain.mine();
      const error = yield* Effect.flip(Fiber.join(waiting));
      assert.instanceOf(error, Tx.Dropped);
      assert.deepStrictEqual([error.reason._tag, error.replacedBy], ["Cancelled", other]);
    }).pipe(requests.provide);
  });
});
