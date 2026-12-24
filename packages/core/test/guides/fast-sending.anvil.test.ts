import { assert } from "@effect/vitest";
import { Effect, Layer, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { anvil as local } from "../../src/chains.ts";
import {
  Abi,
  type Address,
  Block,
  Call,
  Ev,
  Fn,
  type Hex,
  Signer,
  Transport,
  Tx,
  type _,
} from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { Token, Vault } from "../contract/definitions.ts";
import * as ProbeCode from "../fixtures/contracts/Probe.ts";
import { anvil, everyPushTransport } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { Alice, alice } from "../signer/local/kit.ts";
import { quickly, setup } from "../tx/kit.ts";

// The programs of `guides/fast-sending`, run as the page has them. Only the node, the key and
// the contract differ: the contract the bot writes to is the fixture `Probe`, whose `set`
// keeps a number and says so in an event.

// function set(uint256 next): what the bot writes at every block
const set = Fn.nonpayable<[next: _]>()("set", { inputs: [Abi.uint256] });

class Set extends Ev.make("Set", { sender: Abi.indexed(Abi.address), value: Abi.uint256 }) {}

// Every field set: nothing is estimated, so nothing is asked before the send.
const fields = {
  gas: 200_000n,
  maxFeePerGas: 50n * 10n ** 9n, // the most you pay per gas, base fee included
  maxPriorityFeePerGas: 2n * 10n ** 9n,
};

/**
 * The bot of the page: at every block, one transaction, and no wait for its receipt. The page
 * runs it for ever with `Stream.runForEach`: here each send is given, to look at it. The page
 * writes the oracle as a constant, `ORACLE`: here it is the one the test deployed.
 */
const bot = (oracle: Address.Address) =>
  // One request per block: eth_sendRawTransaction.
  Block.refresh((head) =>
    Effect.map(Tx.submit(set(head.number).at(oracle), { fields }), (pending) => ({
      head,
      pending,
    })),
  ).pipe(Stream.mapEffect(Effect.fromResult));

type Calls = ReadonlyArray<Call.Call<unknown, unknown>>;
type Fees = { readonly maxFeePerGas: bigint; readonly maxPriorityFeePerGas: bigint };

/** Ahead of time: a gas limit for each call, the second measured after the first. */
const measure = (calls: Calls, me: Address.Address) =>
  Effect.map(Tx.simulate(calls, { from: me, method: "simulateV1" }), ({ gas }) => gas);

/** When it matters: all are signed and sent, with nonces in a row. One request per call. */
const fire = (calls: Calls, gas: ReadonlyArray<bigint>, fees: Fees) =>
  Tx.submit(calls, { fields: gas.map((limit) => ({ ...fees, gas: limit })) });

/** Two transactions, signed and not sent: what `eth_sendBundle` takes. */
const bundle = (first: Call.Call<unknown>, second: Call.Call<unknown>, fields: Tx.Fields) =>
  Effect.gen(function* () {
    const one = yield* Signer.signTransaction(first, { fields: fields });
    // Signing takes no nonce: without this, both would carry the same one.
    const two = yield* Signer.signTransaction(second, {
      fields: { ...fields, nonce: one.nonce + 1 },
    });
    return [one, two] as const; // the page gives their `raw`
  });

/** The methods the node was asked from the `from`-th request on, in alphabetical order. */
const asked = (requests: ReadonlyArray<Counting.Request>, from = 0) =>
  requests
    .slice(from)
    .map((request) => request.method)
    .sort();

/** The requests of sending, among all those of a program that also follows the blocks. */
const sending = (requests: ReadonlyArray<Counting.Request>) =>
  requests
    .map((request) => request.method)
    .filter((method) => /chainId|TransactionCount|estimate|Priority|Raw|gasPrice/.test(method));

everyPushTransport("guides/fast-sending: the bot, with blocks that are pushed", (it) => {
  it.effect("sends one transaction per head, in the next block, each with one request", () =>
    Effect.gen(function* () {
      const oracle = yield* deploy(ProbeCode);
      const requests = Counting.make();
      // anvil mines a block per transaction, and nothing else mines here: each send brings the
      // head that triggers the next. A head that came between the subscription and the first
      // read would be lost for good, and the bot would wait for ever: none is.
      const sent = yield* bot(oracle).pipe(Stream.take(3), Stream.runCollect, requests.provide);
      assert.strictEqual(sent.length, 3);
      for (const { head, pending } of sent) {
        const [receipt] = yield* Tx.wait(pending);
        // in the block after the one that triggered it, with the number of that one
        assert.strictEqual(receipt!.blockNumber, head.number + 1n);
        assert.deepStrictEqual(
          Ev.decode(Set, receipt!.logs).map((event) => event.value),
          [head.number],
        );
      }
      assert.deepStrictEqual(sending(requests.requests), [
        "eth_chainId",
        "eth_getTransactionCount",
        "eth_sendRawTransaction",
        "eth_sendRawTransaction",
        "eth_sendRawTransaction",
      ]);
    }).pipe(Effect.provide(Alice)),
  );
});

anvil("guides/fast-sending", (it) => {
  it.effect("the bot reacts within a block: what a head triggers is in the next block", () =>
    Effect.gen(function* () {
      const oracle = yield* deploy(ProbeCode);
      const requests = Counting.make();
      // anvil mines a block per transaction: each send brings the head that triggers the next
      const sent = yield* bot(oracle).pipe(Stream.take(3), Stream.runCollect, requests.provide);
      assert.strictEqual(sent.length, 3);
      for (const { head, pending } of sent) {
        const [receipt] = yield* Tx.wait(pending);
        // in the block after the one that triggered it, with the number of that one
        assert.strictEqual(receipt!.blockNumber, head.number + 1n);
        assert.deepStrictEqual(
          Ev.decode(Set, receipt!.logs).map((event) => event.value),
          [head.number],
        );
      }
      // The chain and the account's count are asked once. Then a send is one request.
      assert.deepStrictEqual(sending(requests.requests), [
        "eth_chainId",
        "eth_getTransactionCount",
        "eth_sendRawTransaction",
        "eth_sendRawTransaction",
        "eth_sendRawTransaction",
      ]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("the request count of each step, for a local key", () =>
    Effect.gen(function* () {
      const { bob } = yield* setup;
      const requests = Counting.make();
      const transfer = { to: bob, value: 1n };
      const counts = yield* Effect.gen(function* () {
        // The first send of all: the chain and the account's count are asked, once.
        yield* Tx.submit(transfer);
        const first = asked(requests.requests);
        let from = requests.requests.length;
        // Nothing set: the fees and the gas are asked for.
        yield* Tx.submit(transfer);
        const estimated = asked(requests.requests, from);
        from = requests.requests.length;
        // Every field set: the send, and nothing else.
        yield* Tx.submit(transfer, { fields: { ...fields, gas: 21_000n } });
        const set = asked(requests.requests, from);
        from = requests.requests.length;
        // Two calls with nothing set: the fees, one simulation for the gas of both, two sends.
        yield* Tx.submit([transfer, transfer]);
        const several = asked(requests.requests, from);
        return { first, estimated, set, several };
      }).pipe(requests.provide);
      assert.deepStrictEqual(counts, {
        first: [
          "eth_chainId",
          "eth_estimateGas",
          "eth_getBlockByNumber", // the base fee
          "eth_getTransactionCount",
          "eth_maxPriorityFeePerGas",
          "eth_sendRawTransaction",
        ],
        estimated: [
          "eth_estimateGas",
          "eth_getBlockByNumber",
          "eth_getTransactionCount", // whether an earlier nonce is missing
          "eth_maxPriorityFeePerGas",
          "eth_sendRawTransaction",
        ],
        set: ["eth_sendRawTransaction"],
        several: [
          "eth_getBlockByNumber",
          "eth_getTransactionCount", // whether an earlier nonce is missing
          "eth_maxPriorityFeePerGas",
          "eth_sendRawTransaction",
          "eth_sendRawTransaction",
          "eth_simulateV1",
        ],
      });
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("every signature first: two calls that depend on each other, sent in a row", () =>
    Effect.gen(function* () {
      const { alice, token, vault } = yield* setup;
      const calls = [Token(token).approve(vault, 40n), Vault(vault).deposit(40n, alice)];
      const requests = Counting.make();
      const program = Effect.gen(function* () {
        const gas = yield* measure(calls, alice);
        const from = requests.requests.length;
        // only whether the first contract is there, the first time
        const pending = yield* fire(calls, gas, fields);
        const submitting = asked(requests.requests, from);
        // The receipts afterwards, for both.
        const receipts = yield* Tx.wait(pending);
        return { pending, submitting, receipts };
      }).pipe(requests.provide);
      const { pending, submitting, receipts } = yield* program;
      assert.strictEqual(pending._tag, "Transactions");
      const { nonces } = pending as Tx.Transactions;
      assert.deepStrictEqual(nonces, [nonces![0]!, nonces![0]! + 1]);
      assert.deepStrictEqual(submitting, [
        "eth_chainId",
        "eth_getCode",
        "eth_getTransactionCount",
        "eth_sendRawTransaction",
        "eth_sendRawTransaction",
      ]);
      assert.deepStrictEqual(
        receipts.map((receipt) => receipt.status),
        ["success", "success"],
      );
      assert.strictEqual(yield* Vault(vault).balanceOf(alice), 40n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a relay: the signed bytes go there, and everything else to the node", () =>
    Effect.gen(function* () {
      const { bob } = yield* setup;
      const node = yield* AnvilNode.AnvilNode;
      // The relay: another endpoint, which here reaches the same anvil.
      const taken: Array<Hex.Hex> = [];
      const Relay = Transport.layer(local.pipe(Transport.http(node.httpUrl))).pipe(
        Layer.provide(FetchHttpClient.layer),
      );

      /** Signed bytes go to the relay, which is built once. */
      const ViaRelay = Layer.effect(Tx.Broadcast)(
        Effect.map(Layer.build(Relay), (relay) => ({
          send: (raw: Hex.Hex) =>
            Eth.sendRawTransaction(raw).pipe(
              Effect.tap(() => Effect.sync(() => taken.push(raw))),
              Effect.provide(relay),
            ),
        })),
      );

      const requests = Counting.make();
      const receipt = yield* Tx.send({ to: bob, value: 1n }).pipe(
        Effect.provide(ViaRelay),
        requests.provide,
      );
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(taken.length, 1);
      // the node of the program was not asked to send
      assert.strictEqual(requests.count("eth_sendRawTransaction"), 0);
      assert.isAbove(requests.count("eth_getTransactionReceipt"), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("a bundle: signing moves no counter, so the second says its nonce itself", () =>
    Effect.gen(function* () {
      const { bob } = yield* setup;
      const before = yield* Eth.getTransactionCount(alice.address, "latest");
      const [one, two] = yield* bundle(
        { to: bob, value: 1n },
        { to: bob, value: 2n },
        { ...fields, gas: 21_000n },
      );
      assert.deepStrictEqual([one.nonce, two.nonce], [before, before + 1]);
      // nothing was sent
      assert.strictEqual(yield* Eth.getTransactionCount(alice.address, "pending"), before);
      // what a relay does with a bundle: both, in order
      assert.strictEqual(yield* Eth.sendRawTransaction(one.raw), one.hash);
      assert.strictEqual(yield* Eth.sendRawTransaction(two.raw), two.hash);
      // the counter did not see them: the next send finds out, and goes on
      const receipt = yield* Tx.send({ to: bob, value: 3n });
      const sent = yield* Eth.getTransactionByHash(receipt.transactionHash);
      assert.strictEqual(sent?.nonce, before + 2);
    }).pipe(Effect.provide(Alice), quickly),
  );
});
