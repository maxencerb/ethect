import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { decodeErrorResult, decodeFunctionResult, encodeFunctionData } from "viem";
import {
  type Address,
  type Call,
  Delegation,
  type Hash,
  type Hex,
  Signer,
  SignOnly,
  type Tx,
} from "../../src/index.ts";
import { Anvil, Eth, Txpool } from "../../src/rpc.ts";
import { TestSigner } from "../../src/testing.ts";
import * as Probe from "../fixtures/contracts/Probe.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import * as Counting from "../harness/counting.ts";
import { deploy } from "../harness/deploy.ts";
import { bob as Bob, keyOf } from "../signer/local/kit.ts";
import { first, sidecarOf } from "../fixtures/blobs.ts";
import { blobless, parsed } from "../signer/parsed.ts";

const ANVIL = 31337;

/** The first two accounts of the node. */
const users = Effect.map(Eth.accounts(), ([alice, bob]) => ({ alice: alice!, bob: bob! }));

/** A call of the probe, as a signer takes it. */
const call = (to: Address.Address, data: Hex.Hex, value = 0n): Call.Encoded => ({
  to,
  data,
  value,
});
const set = (value: bigint) =>
  encodeFunctionData({ abi: Probe.abi, functionName: "set", args: [value] });
const fail = encodeFunctionData({ abi: Probe.abi, functionName: "fail" });
const pay = encodeFunctionData({ abi: Probe.abi, functionName: "pay" });

/** What the probe's `fail` reverted with: who called it, and the value it held. */
const failed = (data: Hex.Hex | undefined) => {
  const [sender, value] = decodeErrorResult({ abi: Probe.abi, data: data! }).args;
  return [sender.toLowerCase(), value];
};

/** The value the probe holds. */
const valueOf = (probe: Address.Address) =>
  Effect.map(
    Eth.call({ to: probe, data: encodeFunctionData({ abi: Probe.abi, functionName: "value" }) }),
    (data) => decodeFunctionResult({ abi: Probe.abi, functionName: "value", data }),
  );

/** Hands calls of `from` to the signer in context, on anvil's chain. */
const submit = (
  from: Address.Address,
  calls: ReadonlyArray<Call.Encoded>,
  more: Partial<Parameters<Signer.Sender["Service"]["submit"]>[0]> = {},
) =>
  Signer.Sender.use((signer) =>
    signer.submit({ calls, atomic: true, from, chainId: ANVIL, ...more }),
  );

/** What a handle of the signer in context stands at. */
const status = (handle: Tx.Pending) =>
  Signer.Sender.use((signer) => signer.status(handle as Tx.Handle));

/** A signer that says it can do nothing special. */
const Plain = TestSigner.layer();
/** A signer that runs several calls as one. */
const Batching = TestSigner.layer({ atomic: "supported" });

anvil("TestSigner: what it is", (it) => {
  it.effect("holds the accounts of anvil, or those it is given", () =>
    Effect.gen(function* () {
      const accounts = yield* Eth.accounts();
      assert.deepStrictEqual(yield* Signer.accounts.pipe(Effect.provide(Plain)), accounts);
      assert.strictEqual(yield* Signer.address.pipe(Effect.provide(Plain)), accounts[0]);
      const Second = TestSigner.layer({ accounts: [accounts[1]!] });
      assert.strictEqual(yield* Signer.address.pipe(Effect.provide(Second)), accounts[1]);
    }),
  );

  it.effect("says of itself what it was told", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const capabilities = (options?: TestSigner.Options) =>
        Signer.Sender.use((signer) => signer.capabilities(alice, ANVIL)).pipe(
          Effect.provide(TestSigner.layer(options)),
        );
      assert.deepStrictEqual(yield* capabilities(), {
        atomic: "unsupported",
        unattended: false,
        all: {},
      });
      assert.deepStrictEqual(yield* capabilities({ atomic: "ready", unattended: true }), {
        atomic: "ready",
        unattended: true,
        all: {},
      });
    }),
  );

  it.effect("signs nothing that is not sent: it holds no key", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const signer = yield* Signer.Signer;
      const sender = yield* Signer.Sender;
      const message = yield* Effect.flip(signer.signMessage(alice, "0x68656c6c6f"));
      assert.strictEqual(message._tag, "SignerError");
      assert.include(message.message, "holds no key");
      const typed = yield* Effect.flip(
        signer.signTypedData(alice, { domain: {}, types: {}, primaryType: "Mail", message: {} }),
      );
      assert.strictEqual(typed._tag, "SignerError");
      const transaction = yield* Effect.flip(sender.signTransaction(alice, call(bob, "0x"), {}));
      assert.strictEqual(
        transaction._tag === "TxUnsupported" && transaction.reason._tag,
        "Signing",
      );
    }).pipe(Effect.provide(Plain)),
  );
});

anvil("TestSigner: one transaction per call", (it) => {
  it.effect("sends a call with the node's estimate of its gas, and the margin", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const counter = Counting.make();
      const pending = yield* submit(alice, [call(probe, pay, 5n)]).pipe(counter.provide);
      assert.strictEqual(pending._tag, "Transactions");
      const { hashes, ...rest } = pending as Tx.Transactions;
      assert.deepStrictEqual(rest, { _tag: "Transactions", from: alice, chainId: ANVIL });
      assert.deepStrictEqual(
        counter.requests.map((request) => request.method),
        // the block says the most a transaction may ask for
        ["eth_estimateGas", "eth_getBlockByNumber", "eth_sendTransaction"],
      );
      const receipt = yield* Chain.mined(hashes[0]!);
      assert.strictEqual(receipt.status, "success");
      const { gas } = (yield* Eth.getTransactionByHash(hashes[0]!))!;
      assert.isTrue(gas! > (receipt.gasUsed * 6n) / 5n - 2n);
      assert.strictEqual(yield* Eth.getBalance(probe, "latest"), 5n);
    }).pipe(Effect.provide(Plain)),
  );

  it.effect("sends nothing when the estimate finds a revert, and gives its data", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const counter = Counting.make();
      const reverted = yield* Effect.flip(submit(alice, [call(probe, fail)])).pipe(counter.provide);
      assert.strictEqual(reverted._tag, "EstimateReverted");
      const { call: index, data } = reverted as Signer.Estimate.Reverted;
      assert.strictEqual(index, 0);
      assert.deepStrictEqual(failed(data), [alice, 0n]);
      assert.strictEqual(counter.count("eth_sendTransaction"), 0);
    }).pipe(Effect.provide(Plain)),
  );

  it.effect("does not estimate a call whose gas is set: a revert is then mined", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const counter = Counting.make();
      const transaction = { gas: 100_000n, nonce: undefined };
      const pending = yield* submit(alice, [call(probe, fail)], { fields: transaction }).pipe(
        counter.provide,
      );
      assert.strictEqual(counter.count("eth_estimateGas"), 0);
      const receipt = yield* Chain.mined((pending as Tx.Transactions).hashes[0]!);
      assert.strictEqual(receipt.status, "reverted");
      const sent = yield* Eth.getTransactionByHash(receipt.transactionHash);
      assert.strictEqual(sent!.gas, 100_000n);
    }).pipe(Effect.provide(Plain)),
  );

  it.effect("sends the call, with the fees of a transaction that was read and given whole", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const pending = yield* submit(alice, [call(bob, "0x", 5n)], { fields: parsed });
      const { transactionHash } = yield* Chain.mined((pending as Tx.Transactions).hashes[0]!);
      const mined = (yield* Eth.getTransactionByHash(transactionHash))!;
      assert.deepStrictEqual([mined.to, mined.value, mined.input], [bob, 5n, "0x"]);
      assert.strictEqual(mined.type === "eip1559" && mined.chainId, ANVIL);
      assert.strictEqual(mined.type === "eip1559" && mined.maxFeePerGas, parsed.maxFeePerGas);
    }).pipe(Effect.provide(Plain)),
  );

  it.effect("is mined under a limit, one call or several as one", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const limit = 10n ** 9n;
      yield* Anvil.setNextBlockBaseFeePerGas(limit / 2n);
      yield* Anvil.mine(1);
      const gift = call(bob, "0x", 1n);
      const one = yield* Effect.provide(submit(alice, [gift], { limit }), Plain);
      const both = yield* Effect.scoped(
        Effect.provide(submit(alice, [gift, gift], { limit }), Batching),
      );
      const hashes = [
        ...(one._tag === "Transactions" ? one.hashes : []),
        ...(both._tag === "Handle" ? [both.id as Hash.Hash] : []),
      ];
      assert.lengthOf(hashes, 2);
      for (const hash of hashes) {
        const sent = yield* Eth.getTransactionByHash(hash);
        assert.isTrue(sent?.type === "eip1559" && sent.maxFeePerGas <= limit);
        assert.strictEqual((yield* Eth.getTransactionReceipt(hash))?.status, "success");
      }
    }),
  );

  it.effect("refuses a transaction of blobs, and sends nothing", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const counter = Counting.make();
      const calls = [call(bob, "0x"), call(bob, "0x")];
      const refused = yield* Effect.forEach(
        [...blobless, ["with them", { sidecar: yield* sidecarOf(first) }] as const],
        ([, fields]) => Effect.flip(submit(alice, calls, { atomic: false, fields: [{}, fields] })),
      ).pipe(counter.provide);
      assert.strictEqual(refused.length, 6);
      for (const error of refused) {
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Signing");
        assert.strictEqual(
          error.message,
          "TestSigner sends no blobs: send them with Signer.privateKey",
        );
      }
      assert.deepStrictEqual(counter.requests, []);
    }).pipe(Effect.provide(Plain)),
  );

  it.effect("sends the authorizations of another account, and delegates to nothing itself", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      yield* Anvil.setCode(simple7702.address, simple7702.code);
      const authorization = yield* Signer.signAuthorization(simple7702.address).pipe(
        Effect.provide(SignOnly.privateKey(keyOf(Bob))),
      );
      const fields = { authorizationList: [authorization] };
      const pending = yield* submit(alice, [call(bob, "0x")], { fields });
      yield* Chain.mined((pending as Tx.Transactions).hashes[0]!);
      const code = yield* Eth.getCode(bob, "latest");
      assert.strictEqual(code, Delegation.toCode(simple7702.address));

      const counter = Counting.make();
      const refused = yield* Effect.all([
        Effect.flip(submit(alice, [{ to: undefined, data: "0x6001", value: 0n }], { fields })),
        Effect.flip(
          submit(alice, [call(bob, "0x")], {
            delegate: {
              address: simple7702.address,
              authorize: () => Effect.succeed(authorization),
            },
          }),
        ),
      ]).pipe(counter.provide);
      assert.deepStrictEqual(
        refused.map((error) => error._tag === "TxUnsupported" && error.reason._tag),
        ["Creation", "Signing"],
      );
      assert.match(refused[0]!.message, /deploys no contract/);
      assert.match(refused[1]!.message, /holds no key/);
      assert.deepStrictEqual(counter.requests, []);
    }).pipe(Effect.provide(Plain)),
  );

  it.effect("sends several calls in order when they need not be one, each with its fields", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const calls = [call(probe, set(1n)), call(probe, set(2n))];
      const transaction = [{ gas: 90_000n }, { gas: 80_000n }];
      const pending = yield* submit(alice, calls, { atomic: false, fields: transaction });
      const { hashes } = pending as Tx.Transactions;
      assert.strictEqual(hashes.length, 2);
      const [first, second] = yield* Effect.forEach(hashes, Chain.mined);
      // In order on the chain. A node may mine two transactions that reach it together in
      // one block: the second is then later in that block, and not in a later one.
      const later =
        second!.blockNumber > first!.blockNumber ||
        (second!.blockNumber === first!.blockNumber &&
          second!.transactionIndex > first!.transactionIndex);
      assert.isTrue(later, "the second call is after the first");
      const sent = yield* Effect.forEach(hashes, (hash) => Eth.getTransactionByHash(hash));
      assert.strictEqual(sent[1]!.nonce, sent[0]!.nonce! + 1);
      assert.deepStrictEqual(
        sent.map((transaction) => transaction!.gas),
        [90_000n, 80_000n],
      );
      assert.strictEqual(yield* valueOf(probe), 2n);
    }).pipe(Effect.provide(Plain)),
  );

  it.effect("says what went out when a later call is refused", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const calls = [call(probe, set(1n)), call(probe, fail), call(probe, set(3n))];
      const partial = yield* Effect.flip(submit(alice, calls, { atomic: false }));
      assert.strictEqual(partial._tag, "TxPartial");
      const { failedAt, message, sent } = partial as Tx.Partial;
      assert.match(message, /^1 call went out, and the second did not: /);
      assert.strictEqual(failedAt, 1);
      assert.strictEqual(sent.hashes.length, 1);
      // the node signed: this signer knows the hash, and says nothing it does not know
      assert.notProperty(sent, "fields");
      assert.strictEqual((yield* Chain.mined(sent.hashes[0]!)).status, "success");
      assert.strictEqual(yield* valueOf(probe), 1n);
      // one that takes all the gas and does not revert: what the node says of it
      const burner = `0x${"fe".repeat(20)}` as Address.Address;
      yield* Anvil.setCode(burner, "0xfe");
      const burns = [call(probe, set(2n)), call(burner, "0x")];
      const burnt = yield* Effect.flip(submit(alice, burns, { atomic: false }));
      assert.match(burnt.message, /^1 call went out.*the node said: .*opcode/i);
    }).pipe(Effect.provide(Plain)),
  );

  it.effect("deploys with a call that has no target", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const deployment: Call.Encoded = { to: undefined, data: Probe.creation, value: 0n };
      const pending = yield* submit(alice, [deployment]);
      const receipt = yield* Chain.mined((pending as Tx.Transactions).hashes[0]!);
      assert.strictEqual(yield* valueOf(receipt.contractAddress!), 0n);
    }).pipe(Effect.provide(Plain)),
  );

  it.effect("cannot run several calls as one unless told it can, and has no capability", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const calls = [call(probe, set(1n)), call(probe, set(2n))];
      const reason = <A, R>(
        effect: Effect.Effect<
          A,
          { readonly _tag: string; readonly reason?: { readonly _tag: string } },
          R
        >,
      ) => Effect.map(Effect.flip(effect), (error) => error.reason?._tag ?? error._tag);
      assert.strictEqual(yield* reason(submit(alice, calls)), "Atomic");
      const paymaster = { paymasterService: { url: "https://paymaster.example" } };
      assert.strictEqual(
        yield* reason(submit(alice, [calls[0]!], { capabilities: paymaster })),
        "Capability",
      );
      const optional = { paymasterService: { optional: true } };
      const pending = yield* submit(alice, [calls[0]!], { capabilities: optional });
      yield* Chain.mined((pending as Tx.Transactions).hashes[0]!);
      assert.strictEqual(yield* valueOf(probe), 1n);
    }).pipe(Effect.provide(Plain)),
  );
});

anvil("TestSigner: several calls as one", (it) => {
  it.effect("gives a handle that stands where its transaction does", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      yield* Chain.automine(false);
      const handle = yield* submit(alice, [call(probe, set(7n)), call(probe, pay, 5n)]);
      const { id, ...rest } = handle as Tx.Handle;
      assert.deepStrictEqual(rest, { _tag: "Handle", kind: "batch", from: alice, chainId: ANVIL });
      const hashes = [id as Hex.Hex];
      assert.strictEqual((yield* Txpool.status()).pending, 1);
      assert.deepStrictEqual(yield* status(handle), { _tag: "Pending" });
      assert.notStrictEqual(yield* Eth.getCode(alice, "latest"), "0x");

      yield* Chain.mine();
      assert.deepStrictEqual(yield* status(handle), { _tag: "Included", hashes });
      assert.strictEqual(yield* valueOf(probe), 7n);
      assert.strictEqual(yield* Eth.getBalance(probe, "latest"), 5n);
      // once it has seen the transaction mined, the account has its own code back
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
    }).pipe(Effect.provide(Batching)),
  );

  it.effect("sends nothing when a call would revert, and says which one", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const counter = Counting.make();
      const calls = [call(probe, set(7n)), call(probe, fail), call(probe, set(8n))];
      const reverted = yield* Effect.flip(submit(alice, calls)).pipe(counter.provide);
      assert.strictEqual(reverted._tag, "EstimateReverted");
      const { call: index, data } = reverted as Signer.Estimate.Reverted;
      assert.strictEqual(index, 1);
      // the second call saw what the first one wrote
      assert.deepStrictEqual(failed(data), [alice, 7n]);
      assert.deepStrictEqual(
        counter.requests.map((request) => request.method),
        ["eth_estimateGas"],
      );
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
    }).pipe(Effect.provide(Batching)),
  );

  it.effect("refuses fields of each call for what runs as one transaction", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const counter = Counting.make();
      const calls = [call(probe, set(7n)), call(probe, set(8n))];
      const refused = yield* submit(alice, calls, { fields: [{}, { gas: 300_000n }] }).pipe(
        counter.provide,
        Effect.flip,
      );
      assert.strictEqual(refused._tag === "TxUnsupported" && refused.reason._tag, "Atomic");
      assert.deepStrictEqual(counter.requests, []);
    }).pipe(Effect.provide(Batching)),
  );

  it.effect("says why the node refused them", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const calls = [call(probe, set(7n)), call(probe, set(8n))];
      yield* Anvil.setBalance(alice, 1n);
      for (const fields of [{}, { gas: 300_000n }]) {
        const poor = yield* Effect.flip(submit(alice, calls, { fields }));
        assert.strictEqual(poor._tag === "SignerError" && poor.reason._tag, "InsufficientFunds");
      }
    }).pipe(Effect.provide(Batching)),
  );

  it.effect("mines a batch that reverts when its gas is set, and nothing of it is kept", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const calls = [call(probe, set(7n)), call(probe, fail)];
      const handle = yield* submit(alice, calls, { fields: { gas: 300_000n } });
      const hash = (handle as Tx.Handle).id as Hex.Hex;
      yield* Chain.mined(hash);
      assert.deepStrictEqual(yield* status(handle), { _tag: "Reverted", hashes: [hash] });
      assert.strictEqual(yield* valueOf(probe), 0n);
    }).pipe(Effect.provide(Batching)),
  );

  it.effect(
    "does not know a batch whose transaction left the pool, and gives the account its code back",
    () =>
      Effect.gen(function* () {
        const { alice } = yield* users;
        const probe = yield* deploy(Probe);
        yield* Chain.automine(false);
        const handle = yield* submit(alice, [call(probe, set(7n)), call(probe, set(8n))]);
        yield* Chain.drop((handle as Tx.Handle).id as Hex.Hex);
        const error = yield* Effect.flip(status(handle));
        assert(error._tag === "SignerError");
        assert.strictEqual(error.reason._tag, "UnknownBatch");
        assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
      }).pipe(Effect.provide(Batching)),
  );

  it.effect("does not answer for a handle it did not give, nor deploy in a batch", () =>
    Effect.gen(function* () {
      const { alice } = yield* users;
      const probe = yield* deploy(Probe);
      const foreign: Tx.Handle = {
        _tag: "Handle",
        kind: "eip5792",
        id: "mine",
        from: alice,
        chainId: ANVIL,
      };
      const error = yield* Effect.flip(status(foreign));
      assert.strictEqual(error.reason._tag, "UnknownBatch");
      assert.include(error.message, "eip5792");

      const deployment: Call.Encoded = { to: undefined, data: Probe.creation, value: 0n };
      const refused = yield* Effect.flip(submit(alice, [call(probe, set(1n)), deployment]));
      assert.strictEqual(refused._tag === "TxUnsupported" && refused.reason._tag, "Creation");
    }).pipe(Effect.provide(Batching)),
  );

  it.effect("puts every account's code back when its scope closes", () =>
    Effect.gen(function* () {
      const { alice, bob } = yield* users;
      const probe = yield* deploy(Probe);
      yield* Chain.automine(false);
      const calls = [call(probe, set(7n)), call(probe, set(8n))];
      yield* Effect.gen(function* () {
        yield* submit(alice, calls);
        yield* submit(bob, calls);
        assert.notStrictEqual(yield* Eth.getCode(alice, "latest"), "0x");
        assert.notStrictEqual(yield* Eth.getCode(bob, "latest"), "0x");
      }).pipe(Effect.provide(TestSigner.layer({ atomic: "ready" })));
      assert.strictEqual(yield* Eth.getCode(alice, "latest"), "0x");
      assert.strictEqual(yield* Eth.getCode(bob, "latest"), "0x");
    }),
  );
});
