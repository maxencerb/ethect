import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { keccak256 } from "viem";
import { sign, signMessage, signTypedData } from "viem/accounts";
import {
  Blob,
  Delegation,
  type Hex,
  RpcError,
  Signer,
  Transaction,
  Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { blobOf, bytesOf, first, second, sidecarOf } from "../fixtures/blobs.ts";
import { Batching, deployed } from "../delegation/kit.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { Alice, alice, bob, carol, keyOf, mined } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";
import { Blobs, found, Named, namesItsBlob, NEEDS_A_BLOB, OfAnvil } from "./kit.ts";

const pay = { to: bob.address, value: 1n };
const contract = `0x${"cc".repeat(20)}` as typeof bob.address;

const notFound = RpcError.fromWire({ code: -32601, message: "the method does not exist" });

/** The bytes that went to the node. */
const rawOf = (counter: ReturnType<typeof Counting.make>) =>
  counter.requests
    .filter(({ method }) => method === "eth_sendRawTransaction")
    .map(({ params }) => (params as ReadonlyArray<Hex.Hex>)[0]!);

anvil("a transaction that carries blobs", (it) => {
  it.effect("is sent as any other, and its blobs are read back", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first, second);
      const fee = yield* Eth.blobBaseFee();
      const counter = Counting.make();
      const pending = (yield* Tx.submit(pay, { fields: { sidecar } }).pipe(
        counter.provide,
      )) as Tx.Transactions;
      const receipt = (yield* Tx.wait(pending))[0]!;
      assert.deepStrictEqual([receipt.status, receipt.type], ["success", "eip4844"]);
      assert.strictEqual(receipt.blobGasUsed, 2n * Blob.gasPerBlob);
      const [sent] = yield* found(pending);
      assert.deepStrictEqual(sent!.blobVersionedHashes, sidecar.versionedHashes);
      assert.strictEqual(sent!.maxFeePerBlobGas, 2n * fee!);

      // one more question to the node than a transaction without blobs, beside the others
      assert.strictEqual(counter.count("eth_blobBaseFee"), 1);
      const [estimate] = counter.requests.filter(({ method }) => method === "eth_estimateGas");
      assert.deepInclude((estimate!.params as ReadonlyArray<object>)[0], {
        blobVersionedHashes: sidecar.versionedHashes,
      });

      // what went out is the network form, and the hash is that of the transaction without it
      const [raw] = rawOf(counter);
      const apart = yield* Blob.detach(raw!);
      assert.strictEqual(keccak256(apart.raw), pending.hashes[0]);
      assert.deepStrictEqual(apart.sidecar.blobs, sidecar.blobs);

      const blobs = yield* Blob.ofTransaction(receipt.transactionHash);
      assert.deepStrictEqual(blobs, [blobOf(first), blobOf(second)]);
      assert.deepStrictEqual(yield* Blob.toBytes([blobs[0]!]), bytesOf(first.text));
    }).pipe(Effect.provide([Alice, OfAnvil]), quickly),
  );

  it.effect("is what a node checks the proofs of", () =>
    Effect.gen(function* () {
      const { blobs, commitments, proofs } = yield* sidecarOf(first);
      const other = yield* sidecarOf(second);
      // the parts have the right sizes, and the proofs are those of another blob
      const sidecar = new Blob.Sidecar({ blobs, commitments, proofs: other.proofs });
      assert.lengthOf(proofs, 128);
      const error = yield* Effect.flip(Tx.submit(pay, { fields: { sidecar } }));
      assert.strictEqual(error._tag, "RpcError");
      assert.strictEqual(yield* mined(alice.address), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("is measured with the names of its blobs, which a contract reads", () =>
    Effect.gen(function* () {
      yield* Anvil.setCode(contract, NEEDS_A_BLOB);
      const reverted = yield* Effect.flip(Tx.send({ to: contract }));
      assert.strictEqual(reverted._tag, "TxReverted");
      const sidecar = yield* sidecarOf(first);
      const receipt = yield* Tx.send({ to: contract }, { fields: { sidecar } });
      assert.strictEqual(receipt.status, "success");

      // several calls: the blobs go out with the one that names them, and only with it
      const receipts = yield* Tx.send([pay, { to: contract }], { fields: [{}, { sidecar }] });
      assert.deepStrictEqual(
        receipts.map(({ type }) => type),
        ["eip1559", "eip4844"],
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("says why it reverted: it is run again with the names of its blobs", () =>
    Effect.gen(function* () {
      yield* Anvil.setCode(contract, namesItsBlob(Named.selector));
      const sidecar = yield* sidecarOf(second);
      const error = yield* Effect.flip(
        Tx.send({ to: contract, data: Blobs.name() }, { fields: { sidecar, gas: 100_000n } }),
      );
      assert.strictEqual(error._tag, "TxReverted");
      if (error._tag !== "TxReverted") return;
      assert.isTrue(error.reason instanceof Named);
      assert.strictEqual((error.reason as Named).blob, sidecar.versionedHashes[0]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("is replaced with its sidecar and twice the fees: a pending holds no blob", () =>
    Effect.gen(function* () {
      yield* Anvil.setAutomine(false);
      const sidecar = yield* sidecarOf(first);
      const pending = (yield* Tx.submit(pay, { fields: { sidecar } })) as Tx.Transactions;
      const fields = pending.fields![0]!;
      assert.isFalse("sidecar" in fields);
      assert.deepStrictEqual(fields.blobVersionedHashes, sidecar.versionedHashes);
      // and it is stored as any other
      assert.isBelow(JSON.stringify(Tx.toJson(pending)).length, 1_000);

      const higher: Tx.Fields = {
        ...fields,
        maxFeePerGas: 2n * fields.maxFeePerGas!,
        maxPriorityFeePerGas: 2n * fields.maxPriorityFeePerGas!,
        maxFeePerBlobGas: 2n * fields.maxFeePerBlobGas!,
      };
      const alone = yield* Effect.flip(Tx.submit(pay, { fields: higher }));
      assert.include(alone.message, "The blobs are not there");
      const other = yield* sidecarOf(second);
      const wrong = yield* Effect.flip(Tx.submit(pay, { fields: { ...higher, sidecar: other } }));
      assert.include(wrong.message, "blobVersionedHashes are not those of the sidecar");

      const again = (yield* Tx.submit(pay, {
        fields: { ...higher, sidecar },
      })) as Tx.Transactions;
      assert.deepStrictEqual(again.nonces, pending.nonces);
      yield* Anvil.mine();
      const [receipt] = yield* Tx.wait(again);
      assert.strictEqual(receipt!.type, "eip4844");
      assert.strictEqual(yield* Eth.getTransactionReceipt(pending.hashes[0]!), null);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("costs what was set, and then the node is not asked", () =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const sidecar = yield* sidecarOf(first);
      const pending = (yield* Tx.submit(pay, {
        fields: { sidecar, maxFeePerBlobGas: 77n, type: "eip4844" },
      }).pipe(counter.provide)) as Tx.Transactions;
      const [sent] = yield* found(pending);
      assert.strictEqual(sent!.maxFeePerBlobGas, 77n);
      assert.strictEqual(counter.count("eth_blobBaseFee"), 0);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("is signed without being sent, with its blobs in the bytes", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first);
      const signed = yield* Signer.Sender.use((signer) =>
        signer.signTransaction(alice.address, { ...pay, data: "0x" }, { sidecar }),
      );
      const { raw } = yield* Blob.detach(signed.raw);
      const { transaction, signer } = yield* Transaction.parse(raw).pipe(
        Effect.flatMap((read) =>
          Effect.map(Transaction.sender(raw), (signer) => ({ ...read, signer })),
        ),
      );
      assert.strictEqual(signer, alice.address);
      assert.strictEqual(transaction.type, "eip4844");
      assert.strictEqual(yield* mined(alice.address), 0);
      const hash = yield* Eth.sendRawTransaction(signed.raw);
      assert.strictEqual(hash, signed.hash);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("is signed by a device, which is given the transaction and not its blobs", () =>
    Effect.gen(function* () {
      const seen: Array<object> = [];
      const Device = Signer.make({
        address: alice.address,
        signMessage: (raw) =>
          Effect.promise(() => signMessage({ message: { raw }, privateKey: alice.hex })),
        signTypedData: (data) =>
          Effect.promise(() => signTypedData({ ...(data as any), privateKey: alice.hex })),
        signTransaction: (transaction) =>
          Effect.gen(function* () {
            seen.push(transaction);
            const hash = yield* Effect.orDie(Transaction.digest(transaction));
            return yield* Effect.promise(() => sign({ hash, privateKey: alice.hex, to: "hex" }));
          }),
      });
      const sidecar = yield* sidecarOf(first);
      const receipt = yield* Tx.send(pay, { fields: { sidecar } }).pipe(Effect.provide(Device));
      assert.strictEqual(receipt.type, "eip4844");
      assert.lengthOf(seen, 1);
      assert.isFalse("sidecar" in seen[0]!);
      assert.deepInclude(seen[0], { blobVersionedHashes: sidecar.versionedHashes });
    }).pipe(quickly),
  );

  it.effect("runs a batch, once the account delegates", () =>
    Effect.gen(function* () {
      yield* deployed;
      const sidecar = yield* sidecarOf(first);
      const send = Tx.send([pay, { to: carol.address, value: 1n }], {
        batch: "atomic",
        fields: { sidecar },
      });
      // the account would have to delegate in the same transaction
      const error = yield* Effect.flip(send);
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason, "signing");
      assert.include(error.message, "delegate first, in a transaction of its own");
      yield* Delegation.set(simple7702.address);
      const receipts = yield* send;
      assert.deepStrictEqual([...new Set(receipts.map(({ type }) => type))], ["eip4844"]);
    }).pipe(Effect.provide(Batching), quickly),
  );
});

anvil("blobs are not sent, and the node is asked for its chain only,", (it) => {
  const sidecar = sidecarOf(first);
  const cases: ReadonlyArray<
    readonly [
      what: string,
      reason: Tx.Unsupported["reason"],
      message: string,
      submit: (sidecar: Blob.Sidecar) => Effect.Effect<unknown, { readonly message: string }, any>,
    ]
  > = [
    [
      "with each of several calls",
      "signing",
      "would go out with each of the 2 transactions",
      (sidecar) => Tx.submit([pay, pay], { fields: { sidecar } }),
    ],
    [
      "with a deployment",
      "creation",
      "or blobs (EIP-4844) deploys no contract",
      (sidecar) => Tx.submit({ data: "0x5f5ff3" }, { fields: { sidecar, gas: 100_000n } }),
    ],
    [
      "beside authorizations",
      "signing",
      "and not both",
      (sidecar) => Tx.submit(pay, { fields: { sidecar, authorizationList: [] } }),
    ],
    [
      "beside a delegation of the account",
      "signing",
      "and not both",
      (sidecar) => Tx.submit(pay, { fields: { sidecar } }).pipe(Tx.delegate(simple7702.address)),
    ],
    [
      "when a proof is missing",
      "signing",
      "1 commitments and 127 proofs for 1 blobs",
      ({ blobs, commitments, proofs }) =>
        Tx.submit(pay, {
          fields: {
            sidecar: new Blob.Sidecar({ blobs, commitments, proofs: proofs.slice(1) }),
          },
        }),
    ],
    [
      "when a blob is no blob",
      "signing",
      "blobs[0] is not 131072 bytes of hex",
      ({ commitments, proofs }) =>
        Tx.submit(pay, {
          fields: { sidecar: new Blob.Sidecar({ blobs: ["0x00"], commitments, proofs }) },
        }),
    ],
    [
      "when there are more than six",
      "signing",
      "from 1 to 6 blobs, and these are 7",
      ({ blobs, commitments, proofs }) => {
        const seven = <A>(list: ReadonlyArray<A>) => Array.from({ length: 7 }, () => list).flat();
        return Tx.submit(pay, {
          fields: {
            sidecar: new Blob.Sidecar({
              blobs: seven(blobs),
              commitments: seven(commitments),
              proofs: seven(proofs),
            }),
          },
        });
      },
    ],
  ];
  it.effect.each(cases)("%s", ([, reason, message, submit]) =>
    Effect.gen(function* () {
      const counter = Counting.make();
      const error = yield* Effect.flip(submit(yield* sidecar)).pipe(counter.provide);
      assert.strictEqual((error as Tx.Unsupported)._tag, "TxUnsupported", error.message);
      assert.strictEqual((error as Tx.Unsupported).reason, reason);
      assert.include(error.message, message);
      assert.deepStrictEqual(
        [...new Set(counter.requests.map(({ method }) => method))],
        ["eth_chainId"],
      );
    }).pipe(Effect.provide(Signer.privateKey(keyOf(alice)))),
  );

  it.effect("when its chain has no blob fee: the node says `null`, or has no such method", () =>
    Effect.gen(function* () {
      const answers: ReadonlyArray<Transport.Transport["Service"]["request"]> = [
        () => Effect.succeed(null),
        () => Effect.fail(notFound),
      ];
      const made = yield* sidecar;
      const sends = [
        Effect.asVoid(Tx.send(pay, { fields: { sidecar: made } })),
        // the call before it would be accepted alone: a list is refused before any of it goes out
        Effect.asVoid(Tx.send([pay, pay], { fields: [{}, { sidecar: made }] })),
      ];
      const cases = answers.flatMap((answer) => sends.map((send) => [answer, send] as const));
      const errors = yield* Effect.forEach(cases, ([answer, send]) =>
        Effect.flip(send).pipe(
          Effect.updateService(Transport.Transport, (inner) =>
            Transport.Transport.of({
              request: (method, params) =>
                method === "eth_blobBaseFee"
                  ? answer(method, params)
                  : inner.request(method, params),
            }),
          ),
        ),
      );
      for (const error of errors) {
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason, "signing");
        assert.include(error.message, "The node gives no blob fee");
      }
      assert.strictEqual(yield* mined(alice.address), 0);
    }).pipe(Effect.provide(Alice)),
  );
});
