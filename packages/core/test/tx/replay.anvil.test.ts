/**
 * Why a transaction reverted, found by running it again: on the state of the block before, as a
 * transaction of its own block. The contract of these tests looks at the block it runs in.
 */
import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { type Address, Call, type Hash, Revert, RpcError, Transport, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { Closed, Taken, Window } from "../contract/definitions.ts";
import { accounts } from "../crypto/keys.ts";
import * as CompiledWindow from "../fixtures/contracts/Window.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import * as Refusing from "../harness/refusing.ts";
import { ANVIL, fees } from "./kit.ts";

const alice = accounts[0]!;
const bob = accounts[1]!;
const errors = [Closed, Taken] as const;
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
const whyOf = Effect.fnUntraced(function* (hash: Hash.Hash, refusals: Refusing.Refusals = {}) {
  const counting = Counting.make();
  const error = yield* Tx.receipt(hash, { errors }).pipe(
    Effect.flip,
    counting.provide,
    Refusing.over(refusals),
  );
  assert.instanceOf(error, Tx.Reverted);
  return { error, methods: counting.requests.map(({ method }) => method), counting };
});

const found = [
  "eth_getTransactionReceipt",
  "eth_getTransactionByHash",
  "eth_getBlockByHash",
  "eth_call",
];

anvil("a reverted transaction is run again", (it) => {
  it.effect("in a block as its own: what the contract saw is what the block says", () =>
    Effect.gen(function* () {
      const { hash } = yield* late;
      const receipt = yield* Chain.mined(hash);
      const block = yield* Eth.getBlockByHash(receipt.blockHash, false);
      const { error, methods } = yield* whyOf(hash);
      assert.instanceOf(error.reason, Closed);
      assert.deepStrictEqual(
        error.reason,
        new Closed({
          number: block!.number!,
          time: block!.timestamp,
          baseFee: block!.baseFeePerGas!,
          recipient: block!.miner!,
          randomness: BigInt(block!.mixHash!),
          gasLimit: block!.gasLimit,
          price: receipt.effectiveGasPrice!,
        }),
      );
      assert.isAbove(Number(block!.baseFeePerGas), 0);
      assert.deepStrictEqual(methods, found);
    }),
  );

  it.effect("it does not revert again: what came before it in the block changed the outcome", () =>
    Effect.gen(function* () {
      const { at, closedAt } = yield* window;
      yield* sent({ to: at, data: Window.enterFirst() });
      const second = yield* sent({ to: at, data: Window.enterFirst() });
      yield* minedAt(closedAt);
      const { error, methods } = yield* whyOf(second);
      assert.deepStrictEqual(error.reason, new Tx.Unexplained({ replay: "passes" }));
      assert.isUndefined(error.cause);
      assert.strictEqual(
        error.message,
        "A call reverted: It does not revert when it is run again: what came before it in the block changed the outcome. Simulate it before you send it again",
      );
      assert.deepStrictEqual(methods, found);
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
      assert.deepStrictEqual(methods, found);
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
      assert.match(error.message, /Reverted without data \(the node said: .*InvalidFEOpcode/);
      // it is not asked again without the fields of its block
      assert.deepStrictEqual(methods, found);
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
  it.effect("a node that refuses block overrides is asked again without them", () =>
    Effect.gen(function* () {
      const { at, closedAt } = yield* window;
      const hash = yield* sent({ to: at, data: Window.refuse() });
      yield* minedAt(closedAt);
      const { error, methods, counting } = yield* whyOf(hash, { blockOverrides: true });
      assert.deepStrictEqual(error.reason, new Revert.Unknown({ selector: "0x", data: "0x" }));
      assert.isUndefined(error.cause);
      assert.deepStrictEqual(methods, [...found, "eth_call"]);
      // the call alone, at the block before: no field of the block, and no price
      const params = counting.requests.at(-1)!.params as ReadonlyArray<object>;
      assert.strictEqual(params.length, 2);
      assert.hasAllKeys(params[0], ["from", "to", "data", "value", "gas"]);
    }),
  );

  it.effect("there it says nothing of its own block when it passes: unanswered, not passes", () =>
    Effect.gen(function* () {
      const { hash } = yield* late;
      const { error } = yield* whyOf(hash, { blockOverrides: true });
      assert.deepStrictEqual(error.reason, new Tx.Unexplained({ replay: "unanswered" }));
      assert.strictEqual(
        error.message,
        "A call reverted: The node could not run it again as in its block, so the reason is not known. Ask a node that has the state of older blocks (the node said: too many arguments, want at most 3)",
      );
    }),
  );

  it.effect(
    "nor when one before it in its block made it revert: the state is still the one before",
    () =>
      Effect.gen(function* () {
        const { at, closedAt } = yield* window;
        const first = yield* sent({ to: at, data: Window.enterFirst() });
        const second = yield* sent({ to: at, data: Window.enterFirst() });
        yield* minedAt(closedAt);
        const { blockNumber } = yield* Chain.mined(first);
        const { error, counting } = yield* whyOf(second, { blockOverrides: true });
        // on the state its block left, it would revert with Taken: right here, and a guess elsewhere
        assert.deepStrictEqual(error.reason, new Tx.Unexplained({ replay: "unanswered" }));
        const calls = counting.requests.filter(({ method }) => method === "eth_call");
        const before = `0x${(blockNumber - 1n).toString(16)}`;
        assert.deepStrictEqual(
          calls.map(({ params }) => (params as ReadonlyArray<unknown>)[1]),
          [before, before],
        );
      }),
  );

  it.effect("a sender that could not pay in the block before is run at no price", () =>
    Effect.gen(function* () {
      const { at, closedAt } = yield* window;
      const hash = yield* sent({ to: at, data: Window.refuse() });
      yield* minedAt(closedAt);
      // paid by a transaction before its own, it had nothing in the block before: Geth's words
      const poor = Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            method === "eth_call" && "gasPrice" in (params as ReadonlyArray<object>)[0]!
              ? Effect.fail(
                  RpcError.fromWire({
                    code: -32000,
                    message: "err: insufficient funds for gas * price + value",
                  }),
                )
              : inner.request(method, params),
        }),
      );
      const { error, methods } = yield* whyOf(hash).pipe(poor);
      assert.deepStrictEqual(error.reason, new Revert.Unknown({ selector: "0x", data: "0x" }));
      assert.deepStrictEqual(methods, [...found, "eth_call"]);
    }),
  );

  it.effect("a node that no longer has the transaction, or cannot be reached: unanswered", () =>
    Effect.gen(function* () {
      const { hash } = yield* late;
      const forgets = Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            method === "eth_getTransactionByHash"
              ? Effect.succeed(null)
              : inner.request(method, params),
        }),
      );
      const forgotten = yield* whyOf(hash).pipe(forgets);
      assert.deepStrictEqual(forgotten.error.reason, new Tx.Unexplained({ replay: "unanswered" }));
      const { error } = yield* whyOf(hash, { methods: ["eth_getTransactionByHash"] });
      assert.deepStrictEqual(error.reason, new Tx.Unexplained({ replay: "unanswered" }));
      // a node with no eth_call says so, and it is the cause
      const mute = yield* whyOf(hash, { methods: ["eth_call"] });
      assert.deepStrictEqual(mute.error.reason, new Tx.Unexplained({ replay: "unanswered" }));
      assert.match(mute.error.message, /the node said: the method eth_call does not exist/);
    }),
  );

  it.effect("a chain with a difficulty says its own recipient and randomness", () =>
    Effect.gen(function* () {
      const { hash } = yield* late;
      const receipt = yield* Chain.mined(hash);
      const block = yield* Eth.getBlockByHash(receipt.blockHash, false);
      // as Polygon and BSC answer
      const difficult = Effect.updateService(Transport.Transport, (inner) =>
        Transport.Transport.of({
          request: (method, params) =>
            Effect.map(inner.request(method, params), (answer) =>
              method === "eth_getBlockByHash"
                ? { ...(answer as object), difficulty: "0x2" }
                : answer,
            ),
        }),
      );
      const { counting } = yield* whyOf(hash).pipe(difficult);
      const params = counting.requests.at(-1)!.params as ReadonlyArray<unknown>;
      const hex = (value: bigint) => `0x${value.toString(16)}`;
      assert.deepStrictEqual(params.slice(1), [
        hex(receipt.blockNumber - 1n),
        {},
        {
          number: hex(block!.number!),
          time: hex(block!.timestamp),
          gasLimit: hex(block!.gasLimit),
          baseFeePerGas: hex(block!.baseFeePerGas!),
        },
      ]);
    }),
  );

  it.effect("a block that cannot be read leaves its fields to the node", () =>
    Effect.gen(function* () {
      const { at, closedAt } = yield* window;
      const hash = yield* sent({ to: at, data: Window.refuse() });
      yield* minedAt(closedAt);
      const { error, methods } = yield* whyOf(hash, { methods: ["eth_getBlockByHash"] });
      assert.deepStrictEqual(error.reason, new Revert.Unknown({ selector: "0x", data: "0x" }));
      assert.deepStrictEqual(methods, found);
    }),
  );
});
