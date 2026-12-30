import { assert } from "@effect/vitest";
import { Effect, Layer } from "effect";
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
import { json, make } from "../ens/fakeHttp.ts";
import { blobOf, bytesOf, first, second, sidecarOf } from "../fixtures/blobs.ts";
import { Batching, deployed, oneByOne } from "../delegation/kit.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { anvil, oneAnvil } from "../harness/anvil.ts";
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

/** A node that answers `eth_blobBaseFee` so, and the rest as it did. */
const answeringFee = (answer: Transport.Transport["Service"]["request"]) =>
  Effect.updateService(Transport.Transport, (inner) =>
    Transport.Transport.of({
      request: (method, params) =>
        method === "eth_blobBaseFee" ? answer(method, params) : inner.request(method, params),
    }),
  );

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
      // and what to wait for is read past the blobs: the same bytes, submitted, say the same
      const pending = Tx.fromSigned(signed);
      assert.lengthOf(pending.fields![0]!.blobVersionedHashes!, 1);
      const fields = { ...pending.fields![0]!, sidecar };
      assert.deepStrictEqual(pending, (yield* Tx.submit(pay, { fields })) as Tx.Transactions);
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

  it.effect("runs a batch with one sidecar, once the account delegates", () =>
    Effect.gen(function* () {
      yield* deployed;
      const sidecar = yield* sidecarOf(first);
      const counter = Counting.make();
      const send = Tx.send([pay, { to: carol.address, value: 1n }, pay], {
        fields: { sidecar },
      }).pipe(counter.provide);
      // the account would have to delegate in the same transaction
      const error = yield* Effect.flip(send);
      assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Signing");
      assert.include(error.message, "delegate first, in a transaction of its own");
      yield* Delegation.set(simple7702.address);
      const nonce = yield* mined(alice.address);
      const receipts = yield* send;
      // three calls are one transaction: what is given once is of it
      assert.deepStrictEqual(
        receipts.map(({ status, type }) => [status, type]),
        [["success", "eip4844"]],
      );
      const raws = rawOf(counter);
      assert.deepStrictEqual(
        raws.map((raw) => raw.slice(0, 4)),
        ["0x03"],
      );
      assert.deepStrictEqual((yield* Blob.detach(raws[0]!)).sidecar.blobs, sidecar.blobs);
      assert.strictEqual(yield* mined(alice.address), nonce + 1);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("goes with a later call than the one that delegates", () =>
    Effect.gen(function* () {
      yield* deployed;
      const sidecar = yield* sidecarOf(first);
      const receipts = yield* Tx.send([pay, pay], { fields: [{}, { sidecar }] }).pipe(
        Tx.delegate(simple7702.address),
        oneByOne,
      );
      assert.deepStrictEqual(
        receipts.map(({ type }) => type),
        ["eip7702", "eip4844"],
      );
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("may cost twice what a blob costs now", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first);
      const pending = (yield* Tx.submit(pay, { fields: { sidecar } }).pipe(
        answeringFee(() => Effect.succeed("0x7")),
      )) as Tx.Transactions;
      assert.strictEqual(pending.fields![0]!.maxFeePerBlobGas, 14n);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("is read back from a beacon node, by the time of its block and in its order", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(second, first);
      const receipt = yield* Tx.send(pay, { fields: { sidecar } });
      const block = yield* Eth.getBlockByHash(receipt.blockHash, false);
      const [two, one] = sidecar.versionedHashes;
      // a chain that began at 0, with a slot each second: the slot of a block is its time
      const beacon = make(({ url }) => {
        const { pathname, searchParams } = new URL(url);
        if (pathname.endsWith("/genesis")) return json({ data: { genesis_time: "0" } });
        if (pathname.endsWith("/spec")) return json({ data: { SECONDS_PER_SLOT: "1" } });
        const blob = { [one!]: blobOf(first), [two!]: blobOf(second) }[
          searchParams.get("versioned_hashes")!
        ];
        return pathname.endsWith(`/blobs/${block!.timestamp}`)
          ? json({ data: [blob] })
          : json({ message: "Block not found" }, 404);
      });
      const blobs = yield* Blob.ofTransaction(receipt.transactionHash).pipe(
        Effect.provide(Blob.beacon("https://beacon.example").pipe(Layer.provide(beacon.layer))),
      );
      assert.deepStrictEqual(blobs, [blobOf(second), blobOf(first)]);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("has no blobs to read when there is no such transaction, block or blob", () =>
    Effect.gen(function* () {
      const unknown = `0x${"ab".repeat(32)}` as const;
      const plain = yield* Tx.send(pay);
      yield* Anvil.setAutomine(false);
      const sidecar = yield* sidecarOf(first);
      const waiting = (yield* Tx.submit(pay, { fields: { sidecar } })) as Tx.Transactions;
      const cases = [
        [unknown, "The node knows no transaction"],
        [plain.transactionHash, "carries no blobs"],
        [waiting.hashes[0]!, "is in no block yet"],
      ] as const;
      for (const [hash, message] of cases) {
        const error = yield* Effect.flip(Blob.ofTransaction(hash));
        assert.strictEqual(error._tag === "BlobError" && error.reason._tag, "NotFound", message);
        assert.include(error.message, message);
        assert.include(error.message, hash);
      }
    }).pipe(Effect.provide([Alice, OfAnvil]), quickly),
  );
});

anvil("what is of one transaction, given once for several calls,", (it) => {
  /** A signer that takes calls alone, and refuses them together for this reason. */
  const refusing = (reason: Exclude<Tx.Unsupported["reason"]["_tag"], "OtherCalls">) =>
    Effect.updateService(Signer.Sender, (sender) =>
      Signer.Sender.of({
        ...sender,
        submit: (request) =>
          request.calls.length === 1
            ? sender.submit(request)
            : Effect.fail(
                new Tx.Unsupported({ reason: { _tag: reason }, message: "Not these together" }),
              ),
      }),
    );

  it.effect("does not go out with each when the signer does not take them as one", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(first);
      const cases = [
        ["Atomic", "sidecar", { sidecar }],
        ["UpgradeRejected", "sidecar", { sidecar }],
        ["Gas", "sidecar", { sidecar }],
        ["Atomic", "nonce", { nonce: 0 }],
      ] as const;
      for (const [reason, name, fields] of cases) {
        const counter = Counting.make();
        const error = yield* Tx.send([pay, pay, pay], { fields }).pipe(
          refusing(reason),
          Effect.flip,
          counter.provide,
        );
        assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Signing", reason);
        assert.strictEqual(
          error.message,
          `${name} is of one transaction, and these calls take 3: give fields as a list, with it at the place of its call. They do not go as one: Not these together`,
        );
        assert.deepStrictEqual(rawOf(counter), []);
        assert.strictEqual(yield* mined(alice.address), 0);
      }
      // at the place of its call, it goes out with that one
      const receipts = yield* Tx.send([pay, pay], { fields: [{}, { sidecar }] }).pipe(
        refusing("Atomic"),
      );
      assert.deepStrictEqual(
        receipts.map(({ type }) => type),
        ["eip1559", "eip4844"],
      );
    }).pipe(Effect.provide(Batching), quickly),
  );
});

oneAnvil("blobs are not sent, and the node is asked for its chain only,", (it) => {
  const sidecar = sidecarOf(first);
  const cases: ReadonlyArray<
    readonly [
      what: string,
      reason: Tx.Unsupported["reason"]["_tag"],
      message: string,
      submit: (sidecar: Blob.Sidecar) => Effect.Effect<unknown, { readonly message: string }, any>,
    ]
  > = [
    [
      "with each of several calls",
      "Signing",
      "sidecar is of one transaction, and these calls take 2: give fields as a list",
      (sidecar) => Tx.submit([pay, pay], { fields: { sidecar } }),
    ],
    [
      "with each of several calls that go one by one",
      "Signing",
      "sidecar is of one transaction, and these calls take 2: give fields as a list",
      (sidecar) => Tx.send([pay, pay], { batch: "never", fields: { sidecar } }),
    ],
    [
      "beside another type",
      "Signing",
      "and no gasPrice: leave out type",
      (sidecar) => Tx.submit(pay, { fields: { sidecar, type: "eip1559" } }),
    ],
    [
      "beside the price of an older transaction",
      "Signing",
      "and no gasPrice: leave out gasPrice",
      (sidecar) => Tx.submit(pay, { fields: { sidecar, gasPrice: 1n } }),
    ],
    [
      "when a name of a blob is missing",
      "Signing",
      "blobVersionedHashes are not those of the sidecar",
      (sidecar) => Tx.submit(pay, { fields: { sidecar, blobVersionedHashes: [null as never] } }),
    ],
    [
      "when a commitment has another size",
      "Signing",
      "commitments[0] is not 48 bytes of hex",
      ({ blobs, proofs }) =>
        Tx.submit(pay, {
          fields: { sidecar: new Blob.Sidecar({ blobs, commitments: ["0x00"], proofs }) },
        }),
    ],
    [
      "when a proof has another size",
      "Signing",
      "proofs[127] is not 48 bytes of hex",
      ({ blobs, commitments, proofs }) =>
        Tx.submit(pay, {
          fields: {
            sidecar: new Blob.Sidecar({
              blobs,
              commitments,
              proofs: [...proofs.slice(1), `${proofs[0]!}00`],
            }),
          },
        }),
    ],
    [
      "when what was stored is no sidecar",
      "Signing",
      "blobs, commitments and proofs are three lists",
      () => Tx.submit(pay, { fields: { sidecar: new Blob.Sidecar({} as Blob.Sidecar) } }),
    ],
    [
      "with a deployment",
      "Creation",
      "or blobs (EIP-4844) deploys no contract",
      (sidecar) => Tx.submit({ data: "0x5f5ff3" }, { fields: { sidecar, gas: 100_000n } }),
    ],
    [
      "beside authorizations",
      "Signing",
      "and not both",
      (sidecar) => Tx.submit(pay, { fields: { sidecar, authorizationList: [] } }),
    ],
    [
      "beside a delegation of the account",
      "Signing",
      "and not both",
      (sidecar) => Tx.submit(pay, { fields: { sidecar } }).pipe(Tx.delegate(simple7702.address)),
    ],
    [
      "when a proof is missing",
      "Signing",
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
      "Signing",
      "blobs[0] is not 131072 bytes of hex",
      ({ commitments, proofs }) =>
        Tx.submit(pay, {
          fields: { sidecar: new Blob.Sidecar({ blobs: ["0x00"], commitments, proofs }) },
        }),
    ],
    [
      "when there are more than six",
      "Signing",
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
      assert.strictEqual((error as Tx.Unsupported).reason._tag, reason);
      assert.include(error.message, message);
      assert.deepStrictEqual(
        [...new Set(counter.requests.map(({ method }) => method))],
        ["eth_chainId"],
      );
    }).pipe(Effect.provide(Signer.privateKey(keyOf(alice)))),
  );

  it.effect(
    "when its chain has no blob fee: the node says `null` or 0, or has no such method",
    () =>
      Effect.gen(function* () {
        const answers: ReadonlyArray<Transport.Transport["Service"]["request"]> = [
          () => Effect.succeed(null),
          () => Effect.succeed("0x0"),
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
          Effect.flip(send).pipe(answeringFee(answer)),
        );
        for (const error of errors) {
          assert.strictEqual(error._tag === "TxUnsupported" && error.reason._tag, "Signing");
          assert.include(error.message, "The node gives no blob fee");
        }
        assert.strictEqual(yield* mined(alice.address), 0);
      }).pipe(Effect.provide(Alice)),
  );
});
