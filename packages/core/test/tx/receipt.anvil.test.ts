import { assert } from "@effect/vitest";
import { Effect, Option } from "effect";
import { Err, type Hash, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { TestSigner } from "../../src/testing.ts";
import { ExceededMaxDeposit, Token, Vault } from "../contract/definitions.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import * as Refusing from "../harness/refusing.ts";
import { CAP, fees, sendNow, setup } from "./kit.ts";

/** The methods of what was sent, in order. */
const methods = (requests: ReturnType<typeof Counting.make>) =>
  requests.requests.map((request) => request.method);

/** A deposit over the cap, mined: its gas is set, so nothing is estimated and it is sent. */
const overTheCap = Effect.gen(function* () {
  const { alice, token, vault } = yield* setup;
  yield* sendNow(alice, { to: token, data: Token.approve(vault, 1000n) });
  const call = { to: vault, data: Vault.deposit(CAP + 1n, alice) };
  const pending = yield* Tx.submit(call, { fields: { gas: 200_000n } });
  const hash = (pending as Tx.Transactions).hashes[0]!;
  // anvil answers `eth_sendTransaction` before it mines: the tests below read a transaction
  // that is in its block, whatever the pace of the machine
  yield* Chain.mined(hash);
  return { alice, call, hash };
}).pipe(Effect.provide(TestSigner.layer()));

anvil("Tx.receipt", (it) => {
  // a receipt may come while its block is being built, on some chains: the block says that it is there
  it.effect("in a block: its receipt, once the chain has that block", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const mined = yield* Chain.transfer;
      const found = yield* Tx.receipt(mined.transactionHash).pipe(requests.provide);
      assert.deepStrictEqual(found, Option.some(mined));
      assert.deepStrictEqual(methods(requests), [
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
      ]);
    }),
  );

  it.effect("in the pool: none at once, and no block is waited for", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const [alice, bob] = yield* Eth.accounts();
      yield* Chain.automine(false);
      const hash = yield* Eth.sendTransaction({ from: alice!, to: bob!, value: 1n, ...fees });
      assert.deepStrictEqual(yield* Tx.receipt(hash).pipe(requests.provide), Option.none());
      assert.deepStrictEqual(methods(requests), ["eth_getTransactionReceipt"]);
      yield* Chain.mine();
      const found = yield* Tx.receipt(hash);
      assert.strictEqual(Option.getOrThrow(found).transactionHash, hash);
    }),
  );

  it.effect("a hash nobody knows: none, and not a failure", () =>
    Effect.gen(function* () {
      const nobody = `0x${"5e".repeat(32)}` as Hash.Hash;
      assert.deepStrictEqual(yield* Tx.receipt(nobody), Option.none());
    }),
  );

  it.effect("reverted: TxReverted with its typed reason, never a receipt that says so", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const { alice, call, hash } = yield* overTheCap;
      const error = yield* Tx.receipt(hash, { errors: Err.of([call]) }).pipe(
        Effect.flip,
        requests.provide,
      );
      assert.instanceOf(error, Tx.Reverted);
      assert.instanceOf(error.reason, ExceededMaxDeposit);
      assert.deepStrictEqual(
        [error.reason.receiver, error.reason.assets, error.reason.max],
        [alice, CAP + 1n, CAP],
      );
      // one transaction, which is no call of a list
      assert.isUndefined(error.call);
      assert.deepStrictEqual(
        error.receipts.map((receipt) => [receipt.transactionHash, receipt.status]),
        [[hash, "reverted"]],
      );
      // the receipt and its block, then what finds the reason: what was sent, run again
      assert.deepStrictEqual(methods(requests), [
        "eth_getTransactionReceipt",
        "eth_getBlockByNumber",
        "eth_getTransactionByHash",
        "eth_getBlockByHash",
        "eth_call",
        "eth_call",
      ]);
    }),
  );

  it.effect("reverted, with no errors given: a reason nothing reads", () =>
    Effect.gen(function* () {
      const { hash } = yield* overTheCap;
      const error = yield* Effect.flip(Tx.receipt(hash));
      assert.instanceOf(error, Tx.Reverted);
      // ERC4626ExceededMaxDeposit(address,uint256,uint256)
      assert.strictEqual(
        error.reason._tag === "RevertUnknown" && error.reason.selector,
        "0x79012fb2",
      );
    }),
  );

  it.effect("a node that refuses: its failure, as it is", () =>
    Effect.gen(function* () {
      const mined = yield* Chain.transfer;
      const refusing = Refusing.over({ methods: ["eth_getTransactionReceipt"] });
      const error = yield* Tx.receipt(mined.transactionHash).pipe(Effect.flip, refusing);
      assert.strictEqual(error._tag, "RpcError");
    }),
  );
});
