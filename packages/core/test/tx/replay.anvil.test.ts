/**
 * Why a transaction reverted, found by running it again before its block and after it. What a node
 * may answer besides is in `replay.test.ts`.
 */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Call, type Hash, Revert, RpcError, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import {
  Closed,
  InsufficientAllowance,
  InsufficientBalance,
  Taken,
  Token,
  Vault,
  Window,
} from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import * as CompiledWindow from "../fixtures/contracts/Window.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import * as Refusing from "../harness/refusing.ts";
import { ANVIL, CAP, fees, setup } from "./kit.ts";

const alice = accounts[0]!;
const bob = accounts[1]!;
const gas = 200_000n;

/** Sends a call from an account, its gas set: nothing is estimated, so it is sent to revert. */
const sent = (call: Call.Call<any, any>, from: Address.Address = alice.address, limit = gas) =>
  Effect.flatMap(Call.encode(call), ({ to, data, value }) =>
    Eth.sendTransaction({ from, data, value, gas: limit, ...fees, ...(to && { to }) }),
  );

/** Mines what is in the pool in one block, at a time no other block of the test has. */
const minedAt = Effect.fnUntraced(function* (time: bigint) {
  yield* Anvil.setNextBlockTimestamp(time);
  yield* Chain.mine();
  // another block, which has another time: the head is not where the transaction was
  yield* Chain.mine();
});

/** A contract whose door is closed at one second, the one its transactions are mined at. */
const window = Effect.gen(function* () {
  const at = yield* deploy(CompiledWindow);
  yield* Chain.automine(false);
  const head = yield* Eth.getBlockByNumber("latest", false);
  return { at, closedAt: head!.timestamp + 1000n };
});

/** A transaction that reverts by the time of its block, and is in it. */
const late = Effect.gen(function* () {
  const { at, closedAt } = yield* window;
  const hash = yield* sent({ to: at, data: Window.enter(closedAt) });
  yield* minedAt(closedAt);
  return { at, closedAt, hash };
});

/** Why a transaction reverted, as `Tx.receipt` says it, and what was asked for it. */
const whyOf = Effect.fnUntraced(function* (
  hash: Hash.Hash,
  refusals: Refusing.Refusals = {},
  errors: ReadonlyArray<new (value: any) => unknown> = [Closed, Taken],
) {
  const counting = Counting.make();
  const error = yield* Tx.receipt(hash, { errors }).pipe(
    Effect.flip,
    counting.provide,
    Refusing.over(refusals),
  );
  assert.instanceOf(error, Tx.Reverted);
  return { error, methods: counting.requests.map(({ method }) => method) };
});

const found = [
  "eth_getTransactionReceipt",
  // the chain has the block of the receipt
  "eth_getBlockByNumber",
  "eth_getTransactionByHash",
  "eth_getBlockByHash",
  "eth_call",
  "eth_call",
];

/** The `Tx.Unexplained` a transaction reverted with. */
const unsure = (error: Tx.Reverted) => {
  assert.instanceOf(error.reason, Tx.Unexplained);
  return error.reason;
};

anvil("a reverted transaction is run again", (it) => {
  it.effect("in a block of its number and its time: the contract saw the same", () =>
    Effect.gen(function* () {
      const { closedAt, hash } = yield* late;
      const { blockNumber } = yield* Chain.mined(hash);
      const { error, methods } = yield* whyOf(hash);
      assert.deepStrictEqual(error.reason, new Closed({ number: blockNumber, time: closedAt }));
      assert.deepStrictEqual(methods, found);
    }),
  );

  it.effect("it reverted because of one before it in its block: likely, and what with", () =>
    Effect.gen(function* () {
      const { at, closedAt } = yield* window;
      yield* sent({ to: at, data: Window.enterFirst() });
      const second = yield* sent({ to: at, data: Window.enterFirst() });
      yield* minedAt(closedAt);
      const { error, methods } = yield* whyOf(second);
      const reason = unsure(error);
      assert.strictEqual(reason.replay, "inconclusive");
      assert.instanceOf(reason.likely, Taken);
      assert.isUndefined(error.cause);
      assert.deepStrictEqual(methods, found);
    }),
  );

  it.effect("one before it changed which error it gives: never the wrong one as a fact", () =>
    Effect.gen(function* () {
      const { bob: poor, token, vault } = yield* setup;
      yield* Chain.automine(false);
      // before the block, the vault may take nothing. In it, it may, and there is nothing to take
      yield* sent({ to: token, data: Token.approve(vault, CAP) }, poor);
      const second = yield* sent({ to: vault, data: Vault.deposit(CAP, poor) }, poor);
      yield* Chain.mine();
      const { error } = yield* whyOf(second, {}, [InsufficientAllowance, InsufficientBalance]);
      assert.instanceOf(unsure(error).likely, InsufficientBalance);
    }),
  );

  it.effect("one after it in its block made it pass: what it reverts with before is likely", () =>
    Effect.gen(function* () {
      const { alice: rich, bob: poor, token } = yield* setup;
      yield* Chain.automine(false);
      const first = yield* sent({ to: token, data: Token.transfer(rich, 1n) }, poor);
      yield* sent({ to: token, data: Token.transfer(poor, 1n) }, rich);
      yield* Chain.mine();
      const { transactionIndex } = yield* Chain.mined(first);
      assert.strictEqual(transactionIndex, 0);
      const { error } = yield* whyOf(first, {}, [InsufficientBalance]);
      assert.instanceOf(unsure(error).likely, InsufficientBalance);
    }),
  );

  it.effect("a revert that has no data stays a Revert.Unknown", () =>
    Effect.gen(function* () {
      const { at, closedAt } = yield* window;
      const hash = yield* sent({ to: at, data: Window.refuse() });
      yield* minedAt(closedAt);
      const { error, methods } = yield* whyOf(hash);
      assert.deepStrictEqual(error.reason, new Revert.Unknown({ selector: "0x", data: "0x" }));
      assert.isUndefined(error.cause);
      // once more, with no limit: it is no lack of gas
      assert.deepStrictEqual(methods, [...found, "eth_call"]);
    }),
  );

  it.effect("one that used all its gas has no data either, and the node says what happened", () =>
    Effect.gen(function* () {
      const { at, closedAt } = yield* window;
      const hash = yield* sent({ to: at, data: Window.burn() });
      yield* minedAt(closedAt);
      const { error, methods } = yield* whyOf(hash);
      assert.deepStrictEqual(error.reason, new Revert.Unknown({ selector: "0x", data: "0x" }));
      assert.instanceOf(error.cause, RpcError.RpcError);
      assert.match(error.message, /reverted without data \(the node said: .*InvalidFEOpcode/);
      // once more, with no limit: it is no lack of gas
      assert.deepStrictEqual(methods, [...found, "eth_call"]);
    }),
  );

  it.effect("with the code its authorizations set (EIP-7702)", () =>
    Effect.gen(function* () {
      const { at, closedAt } = yield* window;
      const { data } = yield* Call.encode({ to: bob.address, data: Window.enter(closedAt) });
      const raw = yield* Effect.promise(async () =>
        alice.viem.signTransaction({
          type: "eip7702",
          chainId: ANVIL,
          // the first is the deployment
          nonce: 1,
          to: bob.address,
          data,
          gas,
          ...fees,
          authorizationList: [
            await bob.viem.signAuthorization!({ address: at, chainId: ANVIL, nonce: 0 }),
          ],
        }),
      );
      const hash = yield* Eth.sendRawTransaction(raw);
      yield* minedAt(closedAt);
      const { error } = yield* whyOf(hash);
      assert.instanceOf(error.reason, Closed);
    }),
  );
});

anvil("a reverted transaction the node cannot run in its block", (it) => {
  it.effect("a node that takes no field of a block is asked without them", () =>
    Effect.gen(function* () {
      const { at, closedAt } = yield* window;
      const hash = yield* sent({ to: at, data: Window.refuse() });
      yield* minedAt(closedAt);
      const { error, methods } = yield* whyOf(hash, { blockOverrides: true });
      assert.deepStrictEqual(error.reason, new Revert.Unknown({ selector: "0x", data: "0x" }));
      // without them, and with no limit
      assert.deepStrictEqual(methods, [...found, "eth_call", "eth_call"]);
    }),
  );

  it.effect("there, a contract that looks at the time is only likely", () =>
    Effect.gen(function* () {
      const { closedAt, hash } = yield* late;
      const { blockNumber } = yield* Chain.mined(hash);
      const { error } = yield* whyOf(hash, { blockOverrides: true });
      const reason = unsure(error);
      assert.strictEqual(reason.replay, "inconclusive");
      assert.deepStrictEqual(reason.likely, new Closed({ number: blockNumber, time: closedAt }));
    }),
  );

  it.effect("a node with no eth_call says so, and it is the cause", () =>
    Effect.gen(function* () {
      const { hash } = yield* late;
      const { error } = yield* whyOf(hash, { methods: ["eth_call"] });
      assert.strictEqual(unsure(error).replay, "unanswered");
      assert.match(error.message, /the node said: the method eth_call does not exist/);
    }),
  );

  it.effect("nor does one with no eth_getTransactionByHash hide the revert", () =>
    Effect.gen(function* () {
      const { hash } = yield* late;
      const { error } = yield* whyOf(hash, { methods: ["eth_getTransactionByHash"] });
      assert.strictEqual(unsure(error).replay, "unanswered");
      assert.instanceOf(error.cause, RpcError.RpcError);
    }),
  );
});
