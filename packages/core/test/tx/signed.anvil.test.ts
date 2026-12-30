import { assert } from "@effect/vitest";
import { Effect, Option } from "effect";
import { Address, Call, Delegation, Err, type Hex, Signer, Tx } from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { AnvilNode } from "../../src/testing.ts";
import { ExceededMaxDeposit } from "../contract/definitions.ts";
import { Batching, deposit } from "../delegation/kit.ts";
import { anvil } from "../harness/anvil.ts";
import * as Chain from "../harness/chain.ts";
import { Alice, alice, bob, carol } from "../signer/local/kit.ts";
import { afterwards, CAP, quickly, setup } from "./kit.ts";

const pay = { to: carol.address, value: 1n };
const { simple7702 } = Delegation;

/** Hands the bytes to the node, as a program does that wrote them down first. */
const deliver = ({ raw }: Signer.Signed) => Eth.sendRawTransaction(raw);

anvil("Tx.fromSigned", (it) => {
  it.effect("is what a submit of the same transaction gives, for each type", () =>
    Effect.gen(function* () {
      const accessList = [{ address: bob.address, storageKeys: [`0x${"01".repeat(32)}` as const] }];
      const others: ReadonlyArray<Tx.Fields> = [
        {},
        { type: "legacy" },
        { type: "eip2930", accessList, gasPrice: 3_000_000_000n },
        { accessList },
      ];
      for (const fields of others) {
        const signed = yield* Signer.signTransaction(pay, { fields });
        const pending = Tx.fromSigned(signed);
        // the same fields are the same bytes: the submit has its hash
        const submitted = yield* Tx.submit(pay, { fields: pending.fields! });
        assert.deepStrictEqual(pending, submitted);
        assert.deepStrictEqual(Object.keys(pending), Object.keys(submitted));
        assert.deepStrictEqual(yield* Tx.fromJson(Tx.toJson(pending)), Option.some(pending));
        yield* Tx.wait(pending);
      }
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("is that of a batch, for an account that delegates in it", () =>
    Effect.gen(function* () {
      yield* AnvilNode.placeDelegate(simple7702);
      const data = yield* simple7702.encode([
        { ...pay, data: "0x" },
        { to: bob.address, value: 2n, data: "0x" },
      ]);
      const signed = yield* Signer.signTransaction({ to: alice.address, data }).pipe(
        Tx.delegate(simple7702.address),
      );
      const pending = Tx.fromSigned(signed);
      const batch = [pay, { to: bob.address, value: 2n }];
      const submitted = yield* Tx.submit(batch, { fields: pending.fields![0]! }).pipe(
        Effect.provide(Batching),
      );
      assert.deepStrictEqual(pending, submitted);
      assert.isTrue(pending.atomic);
      const [receipt] = yield* Tx.wait(pending);
      assert.strictEqual(receipt!.type, "eip7702");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("is that of a batch only when the account calls itself with something", () =>
    Effect.gen(function* () {
      // a payment of the account to itself has no calls in it
      const signed = yield* Signer.signTransaction({ to: alice.address, value: 1n });
      const pending = Tx.fromSigned(signed);
      assert.isFalse("atomic" in pending);
      const submitted = yield* Tx.submit(
        { to: alice.address, value: 1n },
        { fields: pending.fields! },
      );
      assert.deepStrictEqual(pending, submitted);

      // the case of a `from` that was kept says nothing
      yield* AnvilNode.placeDelegate(simple7702);
      const batch = { to: alice.address, data: yield* simple7702.encode([{ ...pay, data: "0x" }]) };
      const kept = yield* Signer.signTransaction(batch).pipe(Tx.delegate(simple7702.address));
      const from = Address.checksum(kept.from) as string as Address.Address;
      assert.notStrictEqual(from, kept.from);
      assert.isTrue(Tx.fromSigned({ ...kept, from }).atomic);
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("says which call of the batch reverted, and why", () =>
    Effect.gen(function* () {
      yield* AnvilNode.placeDelegate(simple7702);
      const vault = yield* setup;
      const calls = deposit(vault, CAP + 1n);
      const data = yield* simple7702.encode(
        yield* Effect.forEach(calls, (call) => Call.encode(call)),
      );
      // its gas is set, so that it is signed and mined
      const signed = yield* Signer.signTransaction(
        { to: alice.address, data },
        { fields: { gas: 300_000n, maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 1n } },
      ).pipe(Tx.delegate(simple7702.address), Effect.provide(Alice));
      yield* deliver(signed);
      const error = yield* Effect.flip(Tx.wait(Tx.fromSigned(signed), { errors: Err.of(calls) }));
      assert.isTrue(error._tag === "TxReverted" && error.reason instanceof ExceededMaxDeposit);
      assert.strictEqual(error._tag === "TxReverted" && error.call, 1);
    }).pipe(quickly),
  );

  it.effect("ends in TxDropped when something else took the nonce", () =>
    Effect.gen(function* () {
      const signed = yield* Signer.signTransaction(pay);
      // never sent, and another payment goes out at its nonce
      const other = { to: bob.address, value: 5n };
      yield* Tx.send(other, { fields: { nonce: signed.nonce } });
      const error = yield* Effect.flip(afterwards(Tx.wait(Tx.fromSigned(signed))));
      assert.isTrue(error._tag === "TxDropped" && error.reason._tag === "Replaced");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("is sped up after a reload, and cancelled", () =>
    Effect.gen(function* () {
      yield* Chain.automine(false);
      const signed = yield* Signer.signTransaction(pay);
      yield* deliver(signed);
      const stored = Option.getOrThrow(yield* Tx.fromJson(Tx.toJson(Tx.fromSigned(signed))));
      const faster = yield* Tx.speedUp(stored);
      const sent = yield* Eth.getTransactionByHash(faster.hashes[0]!);
      assert.deepInclude(sent, { nonce: signed.nonce, to: carol.address, value: 1n });
      const cancelled = yield* Tx.cancel(faster);
      yield* Anvil.mine();
      const error = yield* Effect.flip(Tx.wait(cancelled));
      assert.isTrue(error._tag === "TxDropped" && error.reason._tag === "Cancelled");
    }).pipe(Effect.provide(Alice), quickly),
  );

  it.effect("guesses nothing from bytes it does not read", () =>
    Effect.gen(function* () {
      const signed = yield* Signer.signTransaction(pay);
      const { hash, nonce, from, chainId } = signed;
      for (const raw of ["0x7bc0", "0x03c0", "0x03", "0x", "0xzz"] as ReadonlyArray<Hex.Hex>) {
        assert.deepStrictEqual(Tx.fromSigned({ ...signed, raw }), {
          _tag: "Transactions",
          hashes: [hash],
          nonces: [nonce],
          from,
          chainId,
        });
      }
    }).pipe(Effect.provide(Alice)),
  );
});
