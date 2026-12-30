import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { parseTransaction } from "viem";
import {
  type Address,
  type Call,
  type Hex,
  Signature,
  Signer,
  SignOnly,
  Transaction,
  type Transport,
  Tx,
} from "../../src/index.ts";
import { Anvil, Eth, type Receipt } from "../../src/rpc.ts";
import { InsufficientBalance, Token, Vault } from "../contract/definitions.ts";
import { first as blob, sidecarOf } from "../fixtures/blobs.ts";
import { simple7702 } from "../fixtures/delegates.ts";
import { anvil } from "../harness/anvil.ts";
import * as Counting from "../harness/counting.ts";
import { programs } from "../harness/page.ts";
import { Alice, alice, bob, keyOf } from "../signer/local/kit.ts";
import { ANVIL, quickly, sendNow, setup } from "./kit.ts";

const from = alice.address;
const pay = { to: bob.address, value: 7n };
const nobody = `0x${"5a".repeat(20)}` as Address.Address;

/** Another process, that holds the key and has no node: it is given a digest, and signs it. */
const elsewhere = Effect.fnUntraced(function* (unsigned: Tx.Prepared) {
  const digest = yield* Transaction.digest(unsigned);
  const signature = yield* Effect.promise(() => alice.viem.sign({ hash: digest }));
  return yield* Transaction.serialize(unsigned, yield* Signature.fromHex(signature));
});

/** Sends the bytes, and waits for them. */
const sent = Effect.fnUntraced(function* (unsigned: Tx.Prepared) {
  const raw = yield* elsewhere(unsigned);
  const hash = yield* Eth.sendRawTransaction(raw);
  const { nonce, chainId } = unsigned;
  const [receipt] = yield* Tx.wait(Tx.fromSigned({ raw, hash, nonce, chainId, from }));
  return receipt!;
}, quickly);

interface Cold {
  readonly toText: (
    call: Call.Encoded,
    from: Address.Address,
  ) => Effect.Effect<Hex.Hex, unknown, Transport.Transport>;
  readonly sign: (
    text: Hex.Hex,
    confirm: (transaction: Transaction.Unsigned) => Effect.Effect<boolean>,
  ) => Effect.Effect<Hex.Hex, { readonly message: string }, Signer.Digests>;
  readonly send: (
    raw: Hex.Hex,
    text: Hex.Hex,
    from: Address.Address,
  ) => Effect.Effect<Receipt.Receipt, { readonly message: string }, Transport.Transport>;
}

anvil("Tx.prepare, with a key that has no network, as its page has it", (it) => {
  it.effect("it is looked at, signed, checked and sent", () =>
    Effect.gen(function* () {
      const { send, sign, toText } = yield* programs<Cold>("reference/tx/prepare", ["cold.ts"]);
      const Key = SignOnly.privateKey(keyOf(alice));
      const signed = (text: Hex.Hex, says = true) =>
        sign(text, ({ to, value }) => {
          assert.deepStrictEqual({ to, value }, pay);
          return Effect.succeed(says);
        }).pipe(Effect.provide(Key));
      const text = yield* toText({ ...pay, data: "0x" }, from);
      const refused = yield* Effect.flip(signed(text, false));
      assert.strictEqual(refused.message, "The person said no");

      const raw = yield* signed(text);
      // the bytes of another payment, and those of another account
      const other = yield* toText({ ...pay, data: "0x01" }, from);
      for (const [asked, by] of [
        [other, from],
        [text, bob.address],
      ] as const) {
        const { message } = yield* Effect.flip(send(raw, asked, by));
        assert.strictEqual(message, "Another one was signed");
      }
      const before = yield* Eth.getBalance(bob.address);
      const receipt = yield* send(raw, text, from);
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual((yield* Eth.getBalance(bob.address)) - before, pay.value);
    }).pipe(Effect.scoped, quickly),
  );
});

anvil("Tx.prepare: a transaction that another process signs", (it) => {
  it.effect("is the one that a key would sign, and it is mined", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      yield* sendNow(from, { to: token, data: Token.mint(from, 50n) });
      const call = Token.transfer(bob.address, 10n).at(token);
      const unsigned = yield* Tx.prepare(call, { from });
      const own = yield* Signer.signTransaction(call).pipe(Effect.provide(Alice));
      assert.strictEqual(yield* elsewhere(unsigned), own.raw);
      const receipt = yield* sent(unsigned);
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(receipt.transactionHash, own.hash);
      assert.strictEqual(yield* Token.balanceOf(bob.address).at(token), 10n);
    }),
  );

  it.effect("a list has nonces in a row, and the second is measured after the first", () =>
    Effect.gen(function* () {
      const { token, vault } = yield* setup;
      yield* sendNow(from, { to: token, data: Token.mint(from, 50n) });
      const start = yield* Eth.getTransactionCount(from, "pending");
      const all = yield* Tx.prepare(
        [Token.approve(vault, 40n).at(token), Vault.deposit(40n, from).at(vault)],
        { from },
      );
      assert.deepStrictEqual(
        all.map(({ nonce, chainId }) => [nonce, chainId]),
        [
          [start, ANVIL],
          [start + 1, ANVIL],
        ],
      );
      const receipts = yield* Effect.forEach(all, sent);
      assert.deepStrictEqual(
        receipts.map(({ status }) => status),
        ["success", "success"],
      );
    }),
  );

  it.effect("keeps what is set, and the nonces go on from there", () =>
    Effect.gen(function* () {
      const requests = Counting.make();
      const set = { nonce: 70, gas: 30_000n, maxFeePerGas: 9n ** 10n, maxPriorityFeePerGas: 5n };
      const one = yield* requests.provide(Tx.prepare(pay, { from, fields: set }));
      assert.deepStrictEqual({ ...one }, { ...pay, data: "0x", ...set, chainId: ANVIL });
      assert.strictEqual(requests.count("eth_getTransactionCount"), 0);
      const gas = 30_000n;
      const nonces = (fields: ReadonlyArray<Tx.Fields>) =>
        Effect.map(Tx.prepare([pay, pay, pay], { from, fields }), (all) =>
          all.map(({ nonce }) => nonce),
        );
      const now = yield* Eth.getTransactionCount(from, "pending");
      assert.deepStrictEqual(yield* nonces([{ gas, nonce: 70 }, { gas }, { gas }]), [70, 71, 72]);
      assert.deepStrictEqual(yield* nonces([{ gas }, { gas, nonce: 90 }, { gas }]), [now, 90, 91]);
    }),
  );

  it.effect(
    "takes the sender, the fields, the limit and the fee rule that are said around it",
    () =>
      Effect.gen(function* () {
        const rule = Effect.provideService(Tx.Fees, ({ base }) => ({
          maxFeePerGas: 3n * base,
          maxPriorityFeePerGas: 1n,
        }));
        const base = (yield* Eth.getBlockByNumber("latest", false))!.baseFeePerGas!;
        const ruled = yield* rule(Tx.prepare(pay)).pipe(Effect.provide(Alice));
        assert.strictEqual(ruled.maxFeePerGas, 3n * base);
        const held = yield* Tx.prepare(pay, { from }).pipe(
          Tx.maxGasPrice(base + 5n),
          Tx.fields({ gas: 40_000n }),
        );
        assert.deepInclude(held, { maxFeePerGas: base + 5n, gas: 40_000n });
      }),
  );

  it.effect("the bytes that are not signed say all of it", () =>
    Effect.gen(function* () {
      const unsigned = yield* Tx.prepare(pay, { from });
      const { nonce, gas, chainId, maxFeePerGas } = parseTransaction(
        yield* Transaction.serialize(unsigned),
      );
      assert.deepInclude(unsigned, {
        nonce: nonce ?? 0,
        gas: gas!,
        chainId: chainId!,
        maxFeePerGas,
      });
    }),
  );

  it.effect("an authorization of the account takes a nonce, so the next call says its own", () =>
    Effect.gen(function* () {
      yield* Anvil.setCode(simple7702.address, simple7702.code);
      const nonce = yield* Eth.getTransactionCount(from, "pending");
      const own = yield* Signer.signAuthorization(simple7702.address, { nonce: nonce + 1 }).pipe(
        Effect.provide(Alice),
      );
      const all = (second: Tx.Fields) =>
        Tx.prepare([pay, pay], { from, fields: [{ authorizationList: [own] }, second] });
      const refused = yield* Effect.flip(all({}));
      assert(refused._tag === "TxUnsupported");
      assert.include(refused.message, "set the `nonce` of calls[1]");
      const prepared = yield* all({ nonce: nonce + 2 });
      const receipts = yield* Effect.forEach(prepared, sent);
      assert.deepStrictEqual(
        receipts.map(({ status }) => status),
        ["success", "success"],
      );
      assert.strictEqual(yield* Eth.getTransactionCount(from), nonce + 3);
    }),
  );

  it.effect("blobs are beside it, and their names in it", () =>
    Effect.gen(function* () {
      const sidecar = yield* sidecarOf(blob);
      const unsigned = yield* Tx.prepare(pay, { from, fields: { sidecar } });
      assert.notProperty(unsigned, "sidecar");
      assert.deepStrictEqual(unsigned.blobVersionedHashes, sidecar.versionedHashes);
      const { type, maxFeePerBlobGas } = parseTransaction(yield* Transaction.serialize(unsigned));
      assert.strictEqual(type, "eip4844");
      assert.strictEqual(maxFeePerBlobGas, unsigned.maxFeePerBlobGas);
    }),
  );

  it.effect("a call that reverts, or that no contract would hear, is not prepared", () =>
    Effect.gen(function* () {
      const { token } = yield* setup;
      const transfer = Token.transfer(bob.address, 10n ** 30n);
      const reverted = yield* Effect.flip(Tx.prepare(transfer.at(token), { from }));
      assert(reverted._tag === "TxReverted");
      assert.instanceOf(reverted.reason, InsufficientBalance);
      const nowhere = yield* Effect.flip(Tx.prepare(transfer.at(nobody), { from }));
      assert(nowhere._tag === "TxNoContract");
      assert.strictEqual(nowhere.to, nobody);
      const delegates = Tx.prepare(pay, { from }).pipe(Tx.delegate(simple7702.address));
      const unsigned = yield* Effect.flip(delegates.pipe(Effect.provide(Alice)));
      assert(unsigned._tag === "TxUnsupported");
      assert.include(unsigned.message, "Signer.signAuthorization");
    }),
  );

  it.effect("an authorization that is signed goes with it", () =>
    Effect.gen(function* () {
      const nonce = yield* Eth.getTransactionCount(from, "pending");
      const authorization = yield* Signer.signAuthorization(simple7702.address, {
        nonce: nonce + 1,
        deployedLater: true,
      }).pipe(Effect.provide(Alice));
      const fields = { authorizationList: [authorization] };
      const unsigned = yield* Tx.prepare(pay, { from, fields });
      assert.strictEqual((yield* sent(unsigned)).status, "success");
      assert.include(yield* Eth.getCode(from, "latest"), simple7702.address.slice(2).toLowerCase());
    }),
  );

  it.effect("an authorization for another chain is refused: this one would pass over it", () =>
    Effect.gen(function* () {
      const other = { chainId: 1n, address: simple7702.address, nonce: 1n, yParity: 0 } as const;
      const authorizationList = [{ ...other, r: "0x1", s: "0x1" } as const];
      const refused = yield* Effect.flip(Tx.prepare(pay, { from, fields: { authorizationList } }));
      assert(refused._tag === "TxUnsupported");
      assert.include(refused.message, "is signed for chain 1");
    }),
  );

  it.effect("comes after what waits to be mined", () =>
    Effect.gen(function* () {
      yield* Anvil.setAutomine(false);
      const first = yield* Tx.submit(pay);
      const next = yield* Tx.prepare(pay, { from });
      assert.strictEqual(next.nonce, (first as Tx.Transactions).nonces![0]! + 1);
    }).pipe(Effect.ensuring(Effect.orDie(Anvil.setAutomine(true))), Effect.provide(Alice)),
  );

  it.effect("no call is no transaction", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* Tx.prepare([], { from }), []);
    }),
  );
});
