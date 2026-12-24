import { assert } from "@effect/vitest";
import { Effect } from "effect";
import * as Trie from "../../src/crypto/Trie.ts";
import { Address, type Hex } from "../../src/index.ts";
import { Anvil, Eth, Proof } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import { mine, transfer } from "../harness/chain.ts";
import * as Contract from "../harness/contract.ts";
import { pathOf, storage, wordOf } from "../harness/trie.ts";

/** Slots whose paths share eight digits: a small value is then a node inside of another one. */
const CLOSE = [
  [40_364n, 105_566n],
  [50_541n, 125_299n],
  [15_205n, 173_781n],
  [114_992n, 177_240n],
] as const;

anvil("Proof.verify", (it) => {
  it.effect("checks the proofs of a real node, against the state root of their block", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      const contract = yield* Contract.deploy(from!);
      yield* Contract.store(from!, contract, 7);
      const slots = new Map([[0n, 7n]]);
      for (let slot = 1n; slot < 40n; slot++) slots.set(slot, slot ** 40n);
      // both of the first two pairs, and one of the others
      for (const slot of [...CLOSE[0], ...CLOSE[1], CLOSE[2][0], CLOSE[3][0]]) slots.set(slot, 1n);
      yield* Effect.forEach(slots, ([slot, value]) =>
        Anvil.setStorageAt(contract, wordOf(slot), wordOf(value)),
      );
      yield* mine();

      const { stateRoot, number } = (yield* Eth.getBlockByNumber("latest", false))!;
      const absent = [CLOSE[2][1], CLOSE[3][1], 41n, 2n ** 255n];
      const asked = [...slots.keys(), ...absent].map(wordOf);
      const proof = yield* Eth.getProof(contract, asked, number!);
      assert.strictEqual(yield* Proof.verify(proof, stateRoot), proof);
      assert.deepStrictEqual(
        proof.storageProof.map(({ value }) => value),
        [...slots.values(), 0n, 0n, 0n, 0n],
      );

      // the tries of these tests are those of the node: the same root, and the same nodes
      const built = storage(slots);
      assert.strictEqual(proof.storageHash, built.root);
      for (const { key, value, proof: nodes } of proof.storageProof) {
        const found = yield* Effect.fromResult(
          Trie.slot(built.root, Buffer.from(key.slice(2), "hex"), built.prove(pathOf(key))),
        );
        assert.strictEqual(found.value ?? 0n, value);
        const own = yield* Effect.fromResult(
          Trie.slot(built.root, Buffer.from(key.slice(2), "hex"), nodes),
        );
        assert.deepStrictEqual(own, found);
      }

      // what a dishonest node could write
      const [first] = proof.storageProof;
      const lie = { ...proof, storageProof: [{ ...first!, value: 8n }] };
      const { part, key } = yield* Effect.flip(Proof.verify(lie, stateRoot));
      assert.deepStrictEqual([part, key], ["storage", wordOf(0n)]);
      const richer = { ...proof, balance: 1n };
      assert.strictEqual((yield* Effect.flip(Proof.verify(richer, stateRoot))).part, "account");
      // the proof of another block
      yield* transfer;
      const next = (yield* Eth.getBlockByNumber("latest", false))!;
      const late = yield* Effect.flip(Proof.verify(proof, next.stateRoot));
      assert.include(late.message, "Ask for the proof at the block that has this state root");
    }),
  );

  it.effect("checks an account with no storage, and one there is not", () =>
    Effect.gen(function* () {
      const [from] = yield* Eth.accounts();
      yield* transfer;
      const { stateRoot, number } = (yield* Eth.getBlockByNumber("latest", false))!;
      const nobody = Address.makeUnsafe(`0x${"9e".repeat(20)}`);
      for (const [account, slots] of [
        [from!, []],
        [from!, ["0x0", "0x", "0x0"]],
        [nobody, []],
        [nobody, ["0x1"]],
      ] as ReadonlyArray<[Address.Address, ReadonlyArray<Hex.Hex>]>) {
        const proof = yield* Eth.getProof(account, slots, number!);
        assert.strictEqual(yield* Proof.verify(proof, stateRoot), proof);
        assert.strictEqual(proof.balance === 0n, account === nobody);
        const lie = { ...proof, balance: proof.balance + 1n };
        assert.strictEqual((yield* Effect.flip(Proof.verify(lie, stateRoot))).part, "account");
      }
    }),
  );
});
