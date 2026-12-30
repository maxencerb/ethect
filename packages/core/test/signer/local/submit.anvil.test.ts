import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { decodeErrorResult } from "viem";
import { TransportError } from "../../../src/errors/TransportError.ts";
import { RpcError, Signer, Transport, type Tx } from "../../../src/index.ts";
import { contentOf } from "../../../src/internal/content.ts";
import { Anvil, Eth } from "../../../src/rpc.ts";
import * as Probe from "../../fixtures/contracts/Probe.ts";
import { anvil } from "../../harness/anvil.ts";
import * as Counting from "../../harness/counting.ts";
import { deploy } from "../../harness/deploy.ts";
import * as Refusing from "../../harness/refusing.ts";
import { blobless, fields, parsed } from "../parsed.ts";
import {
  Alice,
  alice,
  ANVIL,
  bob,
  carol,
  fail,
  mined,
  pay,
  probe,
  receipts,
  sent,
  set,
  submit,
  transactions,
} from "./kit.ts";

anvil("a local signer sends", (it) => {
  it.effect("one transaction, with the node's estimate of its fees and its gas", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const pending = yield* sent(alice.address, [pay(bob.address, 5n)]).pipe(counter.provide);
      const { hashes, fields, ...rest } = pending;
      assert.deepStrictEqual(rest, {
        _tag: "Transactions",
        nonces: [0],
        contents: [contentOf({ to: bob.address, data: "0x", value: 5n })],
        calls: [pay(bob.address, 5n)],
        from: alice.address,
        chainId: ANVIL,
      });
      assert.deepStrictEqual(counter.requests.map((request) => request.method).sort(), [
        "eth_chainId",
        "eth_estimateGas",
        "eth_getBlockByNumber",
        "eth_getTransactionCount",
        "eth_maxPriorityFeePerGas",
        "eth_sendRawTransaction",
      ]);
      const [receipt] = yield* receipts(pending);
      assert.strictEqual(receipt!.status, "success");
      assert.strictEqual(receipt!.from, alice.address);
      const [transaction] = yield* transactions(pending);
      assert.strictEqual(transaction!.hash, hashes[0]);
      assert.strictEqual(transaction!.type, "eip1559");
      assert.strictEqual(transaction!.value, 5n);
      assert.strictEqual(transaction!.gas, 21_000n);
      // twice the base fee of the block it was estimated on, and the tip
      const tip = transaction!.maxPriorityFeePerGas!;
      const before = (yield* Eth.getBlockByNumber(receipt!.blockNumber - 1n, false))!;
      assert.strictEqual(transaction!.maxFeePerGas, 2n * before.baseFeePerGas! + tip);
      // What it went out with is said, as the node has it: nothing is kept aside to bump it.
      assert.deepStrictEqual(fields, [
        {
          nonce: 0,
          gas: 21_000n,
          maxFeePerGas: transaction!.maxFeePerGas,
          maxPriorityFeePerGas: tip,
        },
      ]);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("what the fields set as it is: nothing is asked but the nonce", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const transaction = { gas: 30_000n, maxFeePerGas: 3n * 10n ** 9n, maxPriorityFeePerGas: 7n };
      const pending = yield* sent(alice.address, [pay(bob.address)], { fields: transaction }).pipe(
        counter.provide,
      );
      assert.deepStrictEqual(
        counter.requests.map((request) => request.method),
        ["eth_chainId", "eth_getTransactionCount", "eth_sendRawTransaction"],
      );
      const [mined] = yield* transactions(pending);
      assert.strictEqual(mined!.gas, 30_000n);
      assert.strictEqual(mined!.maxFeePerGas, 3n * 10n ** 9n);
      assert.strictEqual(mined!.maxPriorityFeePerGas, 7n);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("the call, with the fees of a transaction that was read and given whole", () =>
    Effect.gen(function* () {
      const pending = yield* sent(alice.address, [pay(bob.address, 5n)], { fields: parsed });
      const [mined] = yield* transactions(pending);
      const { to, value, input, chainId, maxFeePerGas, maxPriorityFeePerGas, gas, nonce } = mined!;
      // the call that was given, on the chain of the transport
      assert.deepStrictEqual(
        { to, value, input, chainId },
        { to: bob.address, value: 5n, input: "0x", chainId: ANVIL },
      );
      assert.deepStrictEqual(
        { ...fields, maxFeePerGas, maxPriorityFeePerGas, gas, nonce: Number(nonce) },
        fields,
      );
      // and what it went out with holds nothing of the other call
      assert.deepStrictEqual(pending.fields, [fields]);

      // the same when it is only signed
      const signed = yield* Signer.Sender.use((signer) =>
        signer.signTransaction(alice.address, pay(bob.address, 5n), parsed),
      );
      assert.strictEqual(signed.hash, pending.hashes[0]);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a transaction priced by its gas price when the fields say so", () =>
    Effect.gen(function* () {
      const suggested = yield* Eth.gasPrice();
      const legacy = yield* sent(alice.address, [pay(bob.address)], {
        fields: { type: "legacy" },
      });
      const [first] = yield* transactions(legacy);
      assert.strictEqual(first!.type, "legacy");
      assert.strictEqual(first!.gasPrice, suggested);

      const listed = yield* sent(alice.address, [pay(bob.address)], {
        fields: { gasPrice: 4n * 10n ** 9n, accessList: [] },
      });
      const [second] = yield* transactions(listed);
      assert.strictEqual(second!.type, "eip2930");
      assert.strictEqual(second!.gasPrice, 4n * 10n ** 9n);
      assert.deepStrictEqual(legacy.nonces!.concat(listed.nonces!), [0, 1]);
      // What each went out with: its gas price, and what was set. No field of the other pricing.
      assert.deepStrictEqual(legacy.fields, [
        { nonce: 0, gas: 21_000n, gasPrice: suggested, type: "legacy" },
      ]);
      assert.deepStrictEqual(listed.fields, [
        { nonce: 1, gas: 21_000n, gasPrice: 4n * 10n ** 9n, accessList: [] },
      ]);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a cap that is set, with the node's tip under it", () =>
    Effect.gen(function* () {
      const tip = yield* Eth.maxPriorityFeePerGas();
      const roomy = yield* sent(alice.address, [pay(bob.address)], {
        fields: { maxFeePerGas: 50n * 10n ** 9n },
      });
      const [first] = yield* transactions(roomy);
      assert.strictEqual(first!.maxFeePerGas, 50n * 10n ** 9n);
      assert.strictEqual(first!.maxPriorityFeePerGas, tip);

      // a cap below the node's tip: the tip gives way, or it would be no transaction
      const cap = tip - 1n;
      yield* Anvil.setNextBlockBaseFeePerGas(1n);
      const tight = yield* sent(alice.address, [pay(bob.address)], {
        fields: { maxFeePerGas: cap },
      });
      const [second] = yield* transactions(tight);
      assert.strictEqual(second!.maxFeePerGas, cap);
      assert.strictEqual(second!.maxPriorityFeePerGas, cap);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a tip from the gas price, when the node has no eth_maxPriorityFeePerGas", () =>
    Effect.gen(function* () {
      /** The node, with one method answered as the test says. */
      const answering = (method: string, answer: Effect.Effect<unknown, Transport.Error>) =>
        Effect.updateService(Transport.Transport, (inner) =>
          Transport.Transport.of({
            request: (asked, params) => (asked === method ? answer : inner.request(asked, params)),
          }),
        );
      const missing = Refusing.over({ methods: ["eth_maxPriorityFeePerGas"] });
      const baseFee = Effect.map(
        Eth.getBlockByNumber("latest", false),
        (block) => block!.baseFeePerGas!,
      );

      // what the node asks above the base fee is the tip
      const [base, price] = yield* Effect.all([baseFee, Eth.gasPrice()]);
      const counter = Counting.make();
      const first = yield* sent(alice.address, [pay(bob.address)]).pipe(counter.provide, missing);
      const [fallen] = yield* transactions(first);
      assert.isAbove(Number(price - base), 0);
      assert.strictEqual(fallen!.maxPriorityFeePerGas, price - base);
      assert.strictEqual(fallen!.maxFeePerGas, 2n * base + (price - base));
      assert.strictEqual(counter.count("eth_maxPriorityFeePerGas"), 1);
      assert.strictEqual(counter.count("eth_gasPrice"), 1);
      yield* receipts(first);

      // a gas price under the base fee is no tip, not a tip below zero
      const cheap = answering("eth_gasPrice", Effect.succeed("0x1"));
      const lower = yield* baseFee;
      const second = yield* sent(alice.address, [pay(bob.address)]).pipe(missing, cheap);
      const [floored] = yield* transactions(second);
      assert.strictEqual(floored!.maxPriorityFeePerGas, 0n);
      assert.strictEqual(floored!.maxFeePerGas, 2n * lower);

      // a method that is there and fails is a failure: nothing is guessed in its place
      const failure = RpcError.fromWire({ code: -32000, message: "no tip today" });
      const broken = answering("eth_maxPriorityFeePerGas", Effect.fail(failure));
      const error = yield* Effect.flip(submit(alice.address, [pay(bob.address)])).pipe(broken);
      assert.strictEqual(error, failure);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("three calls together: three nonces in a row, three receipts", () =>
    Effect.gen(function* () {
      const contract = yield* deploy(Probe);
      yield* submit(alice.address, [pay(bob.address)]);
      const counter = Counting.make();
      const calls = [probe(contract, set(1n)), probe(contract, set(2n)), pay(bob.address, 3n)];
      const pending = yield* sent(alice.address, calls).pipe(counter.provide);
      // the deployment and the first transfer took 0 and 1
      assert.deepStrictEqual(pending.nonces, [2, 3, 4]);
      assert.strictEqual(pending.hashes.length, 3);
      const mined = yield* receipts(pending);
      assert.deepStrictEqual(
        mined.map((receipt) => receipt.status),
        ["success", "success", "success"],
      );
      // one estimate of the fees and one simulation for the three, then one send each
      assert.strictEqual(counter.count("eth_simulateV1"), 1);
      // the block is named: a public node of Sepolia refuses the request without it
      const simulation = counter.requests.find(({ method }) => method === "eth_simulateV1");
      assert.strictEqual((simulation!.params as ReadonlyArray<unknown>)[1], "latest");
      assert.strictEqual(counter.count("eth_estimateGas"), 0);
      assert.strictEqual(counter.count("eth_maxPriorityFeePerGas"), 1);
      assert.strictEqual(counter.count("eth_getBlockByNumber"), 1);
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 3);
      // each call has what it used and half as much again
      const sentOnes = yield* transactions(pending);
      for (const [index, receipt] of mined.entries()) {
        assert.isAtLeast(Number(sentOnes[index]!.gas), Number(receipt.gasUsed));
      }
      assert.strictEqual(sentOnes[2]!.gas, 31_500n);
      // one set of fields per hash, in order, each as its transaction is on the node
      assert.deepStrictEqual(
        pending.fields,
        sentOnes.map(({ nonce, gas, maxFeePerGas, maxPriorityFeePerGas }) => ({
          nonce,
          gas,
          maxFeePerGas,
          maxPriorityFeePerGas,
        })),
      );
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("twenty at once from one key: twenty nonces in a row, all mined", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const pendings = yield* Effect.forEach(
        Array.from({ length: 20 }, (_, index) => BigInt(index + 1)),
        (value) => sent(alice.address, [pay(bob.address, value)]),
        { concurrency: "unbounded" },
      ).pipe(counter.provide);
      const nonces = pendings.flatMap((pending) => pending.nonces ?? []);
      assert.deepStrictEqual(
        nonces.toSorted((a, b) => a - b),
        Array.from({ length: 20 }, (_, index) => index),
      );
      yield* Effect.forEach(pendings, receipts);
      assert.strictEqual(yield* mined(alice.address), 20);
      // the node was asked for the account's count once
      assert.strictEqual(counter.count("eth_getTransactionCount"), 1);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("a deployment: a call with no target", () =>
    Effect.gen(function* () {
      const pending = yield* sent(alice.address, [
        { to: undefined, data: Probe.creation, value: 0n },
      ]);
      const [receipt] = yield* receipts(pending);
      assert.strictEqual(receipt!.status, "success");
      assert.notStrictEqual(yield* Eth.getCode(receipt!.contractAddress!, "latest"), "0x");
    }).pipe(Effect.provide(Alice)),
  );
});

anvil("a local signer sends nothing", (it) => {
  const reverted = (error: unknown) => error as Signer.Estimate.Reverted;

  it.effect("when its one call would revert: the estimate says so, with the data", () =>
    Effect.gen(function* () {
      const contract = yield* deploy(Probe);
      const counter = Counting.make();
      const error = yield* Effect.flip(submit(alice.address, [probe(contract, fail)])).pipe(
        counter.provide,
      );
      assert.strictEqual(error._tag, "EstimateReverted");
      assert.strictEqual(reverted(error).call, 0);
      const { args } = decodeErrorResult({ abi: Probe.abi, data: reverted(error).data! });
      assert.strictEqual(args[0].toLowerCase(), alice.address);
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("when one of several would revert: the simulation says which", () =>
    Effect.gen(function* () {
      const contract = yield* deploy(Probe);
      const counter = Counting.make();
      const calls = [probe(contract, set(7n)), probe(contract, fail), probe(contract, set(8n))];
      const error = yield* Effect.flip(submit(alice.address, calls)).pipe(counter.provide);
      assert.strictEqual(error._tag, "EstimateReverted");
      assert.strictEqual(reverted(error).call, 1);
      // the second call saw what the first one wrote
      const { args } = decodeErrorResult({ abi: Probe.abi, data: reverted(error).data! });
      assert.strictEqual(args[1], 7n);
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("when the node has no eth_simulateV1 for several calls, unless their gas is set", () =>
    Effect.gen(function* () {
      const contract = yield* deploy(Probe);
      const calls = [probe(contract, set(1n)), probe(contract, set(2n))];
      const methods = ["eth_simulateV1"];
      const old = Refusing.over({ methods });
      // the public node of World Chain, whose code says that the request is invalid
      const core = { code: -32600, message: "Only core evm requests are allowed." };
      // the gateway of Ronin's, which answers with no JSON-RPC
      const body =
        '{\n  "message":"Method is not whitelist: eth_simulateV1",\n  "request_id":"fd30306b"\n}';
      const listed = new TransportError({
        reason: { _tag: "HttpStatus", status: 400, body },
        message: `api.roninchain.com answered with HTTP status 400: ${body}`,
      });
      const others = [core, listed].map((says) => Refusing.over({ methods, says }));
      for (const node of [old, ...others]) {
        const error = yield* Effect.flip(submit(alice.address, calls)).pipe(node);
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Gas");
        assert.include(error.message, "eth_simulateV1");
      }
      assert.strictEqual(yield* mined(alice.address), 1);

      const transaction = [{ gas: 60_000n }, { gas: 60_000n }];
      const pending = yield* sent(alice.address, calls, { fields: transaction }).pipe(old);
      assert.deepStrictEqual(
        (yield* receipts(pending)).map((receipt) => receipt.status),
        ["success", "success"],
      );
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("when the node simulates fewer calls than it was asked for", () =>
    Effect.gen(function* () {
      const calls = [pay(bob.address, 1n), pay(bob.address, 2n)];
      const error = yield* Effect.flip(submit(alice.address, calls)).pipe(
        Effect.updateService(Transport.Transport, (inner) => {
          const ask = inner.request as (method: string, params: any) => Effect.Effect<any, never>;
          const fewer = (method: string, params: any) =>
            Effect.map(ask(method, params), (answer) =>
              method === "eth_simulateV1"
                ? answer.map((block: any) => ({ ...block, calls: block.calls.slice(0, 1) }))
                : answer,
            );
          return Transport.Transport.of({ request: fewer as typeof inner.request });
        }),
      );
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Gas");
      assert.include(error.message, "the node did not answer for each call");
      assert.strictEqual(yield* mined(alice.address), 0);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("for an account it does not hold, calls that must be one, or another chain", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const reason = <A, R>(
        effect: Effect.Effect<
          A,
          { readonly _tag: string; readonly reason?: { readonly _tag: string } },
          R
        >,
      ) =>
        Effect.map(Effect.flip(effect), (error) =>
          error.reason === undefined ? error._tag : `${error._tag}: ${error.reason._tag}`,
        );
      const calls = [pay(bob.address), pay(carol.address)];
      const refused = yield* Effect.all([
        reason(submit(bob.address, [pay(alice.address)])),
        reason(submit(alice.address, calls, { atomic: true })),
        reason(
          submit(alice.address, [pay(bob.address)], {
            capabilities: { paymasterService: { url: "https://paymaster.example" } },
          }),
        ),
        reason(submit(alice.address, [pay(bob.address)], { chainId: 1 })),
        reason(submit(alice.address, [pay(bob.address)], { fields: { type: "eip4844" } })),
        reason(
          submit(alice.address, [pay(bob.address)], {
            fields: { maxFeePerGas: 1n, maxPriorityFeePerGas: 2n },
          }),
        ),
      ]).pipe(counter.provide);
      assert.deepStrictEqual(refused, [
        "SignerError: Unauthorized",
        "TxUnsupported: Atomic",
        "TxUnsupported: Capability",
        "SignerError: ChainMismatch",
        "TxUnsupported: Signing",
        "SignerError: Unknown",
      ]);
      assert.strictEqual(counter.count("eth_sendRawTransaction"), 0);
      // one call is one transaction, whatever `atomic` says, and an optional capability is none
      const optional = { paymasterService: { optional: true } };
      const pending = yield* sent(alice.address, [pay(bob.address)], {
        atomic: true,
        capabilities: optional,
      });
      assert.deepStrictEqual(pending.nonces, [0]);
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("for a transaction of blobs without its blobs, whether it says its type or not", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const refused = yield* Effect.forEach(blobless, ([, fields]) =>
        Effect.all([
          Effect.flip(submit(alice.address, [pay(bob.address)], { fields })),
          Effect.flip(
            Signer.Sender.use((signer) =>
              signer.signTransaction(alice.address, pay(bob.address), fields),
            ),
          ),
        ]),
      ).pipe(counter.provide);
      assert.deepStrictEqual(
        refused.map((errors) => errors.map(({ message }) => message)),
        blobless.map(() => {
          const message = "The blobs are not there: set `sidecar`, which Blob.sidecar makes";
          return [message, message];
        }),
      );
      for (const error of refused.flat()) {
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Signing");
      }
      // before the node is asked for a fee, a gas limit or a nonce
      assert.deepStrictEqual(
        [...new Set(counter.requests.map((request) => request.method))],
        ["eth_chainId"],
      );
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("for a number its field cannot hold, before it takes a nonce", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      for (const [name, fields] of [
        ["gas", { gas: -1n }],
        ["nonce", { nonce: -1 }],
        ["maxFeePerGas", { maxFeePerGas: 2n ** 256n }],
      ] as const) {
        const error = yield* Effect.flip(
          submit(alice.address, [pay(bob.address)], { fields }).pipe(counter.provide),
        );
        assert.strictEqual(error._tag === "SignerError" && error.reason._tag, "Unknown");
        assert.include(error.message, `${name} is not an unsigned integer its field can hold`);
      }
      assert.deepStrictEqual(
        [...new Set(counter.requests.map((request) => request.method))],
        ["eth_chainId"],
      );
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("for a type it does not know, and it names no other", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        submit(alice.address, [pay(bob.address)], { fields: { type: "0x7e" } }),
      );
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Signing");
      assert.strictEqual(
        error.message,
        "A transaction of type 0x7e cannot be serialised: only legacy, eip2930, eip1559, eip4844, eip7702 can",
      );
    }).pipe(Effect.provide(Alice)),
  );

  it.effect("for a handle: it gives none", () =>
    Effect.gen(function* () {
      const signer = yield* Signer.Sender;
      const handle: Tx.Handle = {
        _tag: "Handle",
        kind: "eip5792",
        id: "0x01",
        from: alice.address,
        chainId: ANVIL,
      };
      const error = yield* Effect.flip(signer.status(handle));
      assert.strictEqual(error.reason._tag, "UnknownBatch");
      assert.include(error.message, "eip5792");
    }).pipe(Effect.provide(Alice)),
  );
});
