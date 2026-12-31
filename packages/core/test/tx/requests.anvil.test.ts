import { assert } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { Block, type Hash, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner } from "../../src/testing.ts";
import { Token, Vault } from "../contract/definitions.ts";
import { anvil, everyPushTransport } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { ANVIL, CAP, eventually, fees, scripted, sendNow, setup } from "./kit.ts";

// What `Tx.wait` sends, case by case: whoever knows is asked first, and blocks are watched only
// when the answer says it is not over. Each test holds the requests of its case, all of them
// and in order. None depends on how fast the machine is: where blocks are polled, the head is
// asked for once in the hour, and where they are pushed, a test waits for what it mines.

/** The head is asked for at once, and not again within a test. */
const once = Effect.provideService(Block.Interval, "1 hour");

/** The methods of what was sent, in order. */
const methods = (requests: ReturnType<typeof Counting.make>) =>
  requests.requests.map((request) => request.method);

/** The same, each with its first param: which transaction, which block. */
const asked = (requests: ReadonlyArray<Counting.Request>) =>
  requests.map(({ method, params }) => [method, Array.isArray(params) ? params[0] : undefined]);

/** A transfer that stays in the pool until a block is mined. */
const pendingTransfer = Effect.gen(function* () {
  const [alice, bob] = yield* Eth.accounts();
  yield* Chain.automine(false);
  const nonce = yield* Eth.getTransactionCount(alice!, "pending");
  const hash = yield* Eth.sendTransaction({ from: alice!, to: bob!, value: 1n, nonce, ...fees });
  return { alice: alice!, nonce, hash };
});

/** A deposit over the cap, mined: its gas is set, so nothing is estimated and it is sent. */
const overTheCap = Effect.gen(function* () {
  const { alice, token, vault } = yield* setup;
  yield* sendNow(alice, { to: token, data: Token.approve(vault, 1000n) });
  const pending = yield* Tx.submit(
    { to: vault, data: Vault.deposit(CAP + 1n, alice) },
    { fields: { gas: 200_000n } },
  );
  const hash = (pending as Tx.Transactions).hashes[0]!;
  // anvil answers `eth_sendTransaction` before it mines: a wait that is counted has to find
  // the transaction in its block, whatever the pace of the machine
  yield* Chain.mined(hash);
  return { hash };
}).pipe(Effect.provide(TestSigner.layer()));

const handle = (from: Tx.Handle["from"]): Tx.Handle => ({
  _tag: "Handle",
  kind: "eip5792",
  id: "0xb47c",
  from,
  chainId: ANVIL,
});

/** A wallet that answers what a test says of a batch, and counts how many times it was asked. */
const wallet = (answer: (asked: number) => Tx.Handle.Status) => {
  const state = { asked: 0 };
  const signer = scripted({ status: () => Effect.sync(() => answer(++state.asked)) });
  return { state, from: signer.account, provide: signer.provide };
};

anvil("Tx.wait: what it asks, where blocks are polled", (it) => {
  // A receipt may come while its block is being built, on some chains: the block at its number says
  // that it is there. One request, whatever the number of receipts in it.
  it.effect("a hash, in a block: its receipt and that block, and that is all", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const mined = yield* Chain.transfer;
      const receipt = yield* Tx.wait(mined.transactionHash).pipe(requests.provide);
      assert.deepStrictEqual(receipt, mined);
      assert.deepStrictEqual(methods(requests), [
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
      ]);
    }).pipe(once),
  );

  // Where the chain is comes first: were the block read before it, a reorg in between would count the
  // blocks of the new chain on one that is gone.
  it.effect("with confirmations: 3: one more request, for where the chain is", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const mined = yield* Chain.transfer;
      yield* Chain.mine(2);
      const receipt = yield* Tx.wait(mined.transactionHash, { confirmations: 3 }).pipe(
        requests.provide,
      );
      assert.deepStrictEqual(receipt, mined);
      assert.deepStrictEqual(methods(requests), [
        "eth_getTransactionReceipt",
        "eth_blockNumber",
        "eth_getBlockByNumber",
      ]);
    }).pipe(once),
  );

  it.effect('with confirmations: "finalized": one more request, for that block', () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const mined = yield* Chain.transfer;
      // anvil's finalized block is 64 blocks behind its head
      yield* Chain.mine(64);
      const receipt = yield* Tx.wait(mined.transactionHash, { confirmations: "finalized" }).pipe(
        requests.provide,
      );
      assert.deepStrictEqual(receipt, mined);
      assert.deepStrictEqual(asked(requests.requests), [
        ["eth_getTransactionReceipt", mined.transactionHash],
        ["eth_getBlockByNumber", "finalized"],
        ["eth_getBlockByNumber", `0x${mined.blockNumber.toString(16)}`],
      ]);
    }).pipe(once),
  );

  it.effect("reverted: the receipt, then what finds the reason", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { hash } = yield* overTheCap;
      const error = yield* Tx.wait(hash).pipe(Effect.flip, requests.provide);
      assert.instanceOf(error, Tx.Reverted);
      // ERC4626ExceededMaxDeposit(address,uint256,uint256): read from the run that reverts again
      assert.strictEqual(
        error.reason._tag === "RevertUnknown" && error.reason.selector,
        "0x79012fb2",
      );
      assert.deepStrictEqual(methods(requests), [
        "eth_getTransactionReceipt",
        // the block that holds it is one of the chain: what is over is signed again
        "eth_getBlockByNumber",
        "eth_getTransactionByHash",
        "eth_getBlockByHash",
        "eth_call",
        "eth_call",
      ]);
    }).pipe(once),
  );

  it.effect("a hash, in no block yet: the receipt, then the head and where it stands", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { hash } = yield* pendingTransfer;
      const waiting = yield* Effect.forkChild(Tx.wait(hash).pipe(requests.provide));
      yield* eventually(() => requests.count("eth_getTransactionCount") === 1);
      // The receipt was asked for once: the first head does not ask for it again.
      assert.deepStrictEqual(methods(requests), [
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
        "eth_getTransactionByHash",
        "eth_getTransactionCount",
      ]);
      yield* Fiber.interrupt(waiting);
    }).pipe(once),
  );

  it.effect("several hashes, all in blocks: their receipts, and no head", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const first = yield* Chain.transfer;
      const second = yield* Chain.transfer;
      const pending: Tx.Transactions = {
        _tag: "Transactions",
        hashes: [first.transactionHash, second.transactionHash],
        from: first.from,
        chainId: ANVIL,
      };
      assert.deepStrictEqual(yield* Tx.wait(pending).pipe(requests.provide), [first, second]);
      // what was submitted is on a chain: the transport says its own, then the receipts, and the block
      // of each
      assert.deepStrictEqual(methods(requests), [
        "eth_chainId",
        "eth_getTransactionReceipt",
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
        "eth_getBlockByNumber",
      ]);
    }).pipe(once),
  );

  it.effect("a handle the wallet says is in a block: the wallet once, then the receipt", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const mined = yield* Chain.transfer;
      const { state, from, provide } = wallet(() => ({
        _tag: "Included",
        hashes: [mined.transactionHash],
      }));
      const receipts = yield* Tx.wait(handle(from)).pipe(provide, requests.provide);
      assert.deepStrictEqual(receipts, [mined]);
      assert.strictEqual(state.asked, 1);
      assert.deepStrictEqual(methods(requests), [
        "eth_chainId",
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
      ]);
    }).pipe(once),
  );

  it.effect("a handle the wallet says is pending: the wallet, then the head and the wallet", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { state, from, provide } = wallet(() => ({ _tag: "Pending" }));
      const waiting = yield* Effect.forkChild(
        Tx.wait(handle(from)).pipe(provide, requests.provide),
      );
      // once before any head, and once at the head the chain is at
      yield* eventually(() => state.asked === 2);
      assert.deepStrictEqual(methods(requests), ["eth_chainId", "eth_getBlockByNumber"]);
      yield* Fiber.interrupt(waiting);
    }).pipe(once),
  );
});

everyPushTransport("Tx.wait: what it asks, where blocks are pushed", (it) => {
  /** The requests of a wait, and its subscriptions: `eth_subscribe` is sent by the connection. */
  const counted = () => {
    const requests = Counting.make();
    const subscriptions = Counting.subscriptions();
    return {
      requests,
      subscriptions,
      provide: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(requests.provide, subscriptions.provide),
    };
  };

  it.effect("a hash, in a block: its receipt, and nothing is subscribed to", () =>
    Effect.gen(function* () {
      const { requests, subscriptions, provide } = counted();
      const mined = yield* Chain.transfer;
      const receipt = yield* Tx.wait(mined.transactionHash).pipe(provide);
      assert.deepStrictEqual(receipt, mined);
      assert.deepStrictEqual(methods(requests), [
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
      ]);
      assert.deepStrictEqual(subscriptions.opened, []);
    }),
  );

  it.effect("with confirmations: 3, and reverted: no subscription either", () =>
    Effect.gen(function* () {
      const { requests, subscriptions, provide } = counted();
      const mined = yield* Chain.transfer;
      yield* Chain.mine(2);
      yield* Tx.wait(mined.transactionHash, { confirmations: 3 }).pipe(provide);
      const { hash } = yield* overTheCap;
      assert.instanceOf(yield* Tx.wait(hash).pipe(Effect.flip, provide), Tx.Reverted);
      assert.deepStrictEqual(methods(requests), [
        "eth_getTransactionReceipt",
        "eth_blockNumber",
        "eth_getBlockByNumber",
        "eth_getTransactionReceipt",
        // the block that holds it is one of the chain: what is over is signed again
        "eth_getBlockByNumber",
        "eth_getTransactionByHash",
        "eth_getBlockByHash",
        "eth_call",
        "eth_call",
      ]);
      assert.deepStrictEqual(subscriptions.opened, []);
    }),
  );

  it.effect(
    "a hash, in no block yet: the receipt, then the heads, pushed, until it is in one",
    () =>
      Effect.gen(function* () {
        const { requests, subscriptions, provide } = counted();
        const { hash } = yield* pendingTransfer;
        const waiting = yield* Effect.forkChild(Tx.wait(hash).pipe(provide));
        yield* eventually(() => requests.count("eth_getTransactionCount") === 1);
        assert.deepStrictEqual(methods(requests), [
          "eth_getTransactionReceipt",
          "eth_getBlockByNumber",
          "eth_getTransactionByHash",
          "eth_getTransactionCount",
        ]);
        yield* Chain.mine();
        const receipt = yield* Fiber.join(waiting);
        assert.strictEqual(receipt.transactionHash, hash);
        // the head that holds it is pushed, and its receipt is the one request it takes
        assert.deepStrictEqual(methods(requests).slice(4), ["eth_getTransactionReceipt"]);
        assert.deepStrictEqual(subscriptions.opened, [["newHeads"]]);
      }),
  );

  it.effect("several hashes, one in no block: the heads are for that one alone", () =>
    Effect.gen(function* () {
      const { requests, subscriptions, provide } = counted();
      const mined = yield* Chain.transfer;
      const { alice, nonce, hash } = yield* pendingTransfer;
      // what a signer that signs in the program gives: the nonce of each is said
      const pending: Tx.Transactions = {
        _tag: "Transactions",
        hashes: [mined.transactionHash, hash],
        fields: [{ nonce: nonce - 1 }, { nonce }],
        from: alice,
        chainId: ANVIL,
      };
      const waiting = yield* Effect.forkChild(Tx.wait(pending).pipe(provide));
      yield* eventually(() => requests.count("eth_getTransactionCount") === 1);
      assert.deepStrictEqual(methods(requests), [
        "eth_chainId",
        "eth_getTransactionReceipt",
        "eth_getTransactionReceipt",
        // the block of the one that is in it, then the head, which is asked for the other one
        "eth_getBlockByNumber",
        "eth_getBlockByNumber",
        "eth_getTransactionCount",
      ]);
      yield* Chain.mine();
      const receipts = yield* Fiber.join(waiting);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.transactionHash),
        [mined.transactionHash, hash],
      );
      // one receipt: of the one that was in no block
      assert.deepStrictEqual(asked(requests.requests.slice(6)), [
        ["eth_getTransactionReceipt", hash],
      ]);
      assert.deepStrictEqual(subscriptions.opened, [["newHeads"]]);
    }),
  );

  it.effect("a handle that is pending: the wallet at each head, then the receipt", () =>
    Effect.gen(function* () {
      const { requests, subscriptions, provide } = counted();
      const { hash } = yield* pendingTransfer;
      let minedAt: number | undefined;
      const {
        state,
        from,
        provide: signed,
      } = wallet((asked) =>
        minedAt !== undefined && asked > minedAt
          ? { _tag: "Included", hashes: [hash as Hash.Hash] }
          : { _tag: "Pending" },
      );
      const waiting = yield* Effect.forkChild(Tx.wait(handle(from)).pipe(signed, provide));
      // once before any head, and once at the head the chain is at
      yield* eventually(() => state.asked === 2);
      assert.deepStrictEqual(methods(requests), ["eth_chainId", "eth_getBlockByNumber"]);
      minedAt = state.asked;
      yield* Chain.mine();
      const receipts = yield* Fiber.join(waiting);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.transactionHash),
        [hash],
      );
      assert.strictEqual(state.asked, 3);
      // the signer named it at a head, and the wait for its receipt begins there
      assert.deepStrictEqual(methods(requests).slice(2), [
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
      ]);
      assert.deepStrictEqual(subscriptions.opened, [["newHeads"]]);
    }),
  );

  it.effect("a handle that is settled: the wallet once, and nothing is subscribed to", () =>
    Effect.gen(function* () {
      const { requests, subscriptions, provide } = counted();
      const mined = yield* Chain.transfer;
      const {
        state,
        from,
        provide: signed,
      } = wallet(() => ({
        _tag: "Included",
        hashes: [mined.transactionHash],
      }));
      assert.deepStrictEqual(yield* Tx.wait(handle(from)).pipe(signed, provide), [mined]);
      assert.strictEqual(state.asked, 1);
      assert.deepStrictEqual(methods(requests), [
        "eth_chainId",
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
      ]);
      assert.deepStrictEqual(subscriptions.opened, []);
    }),
  );
});
