import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { EntryPoint } from "../../src/erc4337.ts";
import { Ev, type Hex, Signer, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { Safe } from "../../src/safe.ts";
import { TestBundler } from "../../src/testing.ts";
import { Batching, chain, deposit } from "../delegation/kit.ts";
import { bob, ether, funded, Mine, recorded, setup } from "../erc4337/kit.ts";
import { hurriedAnvil } from "../harness/anvil.ts";
import * as Safes from "../harness/safes.ts";
import { alice, nobody, signerOf } from "../safe/owners.ts";
import { quickly } from "./kit.ts";

// What leaves an account on a real node, whatever the library says of it: the balances are read.

const tooHigh = (error: { readonly _tag: string }) => {
  assert.instanceOf(error, Signer.Error);
  assert.strictEqual(error.reason._tag, "FeeTooHigh");
};

hurriedAnvil("Under a `maxFee`", (it) => {
  it.effect("a batch of a key is one transaction, with its authorization", () =>
    Effect.gen(function* () {
      const kit = yield* chain;
      const calls = deposit(kit, 40n);
      const signed: Array<Hex.Hex> = [];
      const onSigned = ({ raw }: Signer.Signed) => Effect.sync(() => signed.push(raw));
      const less = yield* Effect.flip(Tx.submit(calls, { maxFee: 10n ** 9n, onSigned }));
      tooHigh(less);
      assert.lengthOf(signed, 0);
      const maxFee = ether / 4_000n;
      const pending = yield* Tx.submit(calls, { maxFee, onSigned });
      const [fields] = (pending as Tx.Transactions).fields!;
      assert.lengthOf((pending as Tx.Transactions).hashes, 1);
      assert.isTrue(fields!.gas! * fields!.maxFeePerGas! <= maxFee);
      // it was the maximum that held it
      assert.isTrue((fields!.gas! + 1n) * fields!.maxFeePerGas! + fields!.gas! > maxFee);
      yield* Tx.wait(pending);
    }).pipe(Effect.provide(Batching), quickly),
  );

  it.effect("the operations of a list take no more than that together", () =>
    Effect.gen(function* () {
      yield* setup;
      const { operations, provide } = recorded();
      yield* Effect.gen(function* () {
        const me = yield* funded;
        const pay = { to: bob, data: "0x", value: 1n } as const;
        const maxFee = ether / 1_500n;
        const receipts = yield* Tx.send([pay, pay], { batch: "never", maxFee });
        const spent = ether - 2n - (yield* Eth.getBalance(me));
        assert.isTrue(spent > 0n && spent <= maxFee);
        assert.lengthOf(operations, 2);
        const gasOf = (operation: Record<string, string>) =>
          BigInt(operation["callGasLimit"]!) +
          BigInt(operation["verificationGasLimit"]!) +
          BigInt(operation["preVerificationGas"]!);
        // what the entry point charged for the first one
        const [event] = Ev.decode(EntryPoint.Contract.UserOperationEvent, receipts[0]!.logs);
        const left = maxFee - event!.actualGasCost;
        const [first, second] = operations.map((operation) => [
          gasOf(operation),
          BigInt(operation["maxFeePerGas"]!),
        ]);
        assert.strictEqual(first![1], maxFee / first![0]!);
        assert.strictEqual(second![1], left / second![0]!);
      }).pipe(Effect.provide(Mine()), provide, Effect.provide(TestBundler.layer()));
    }).pipe(quickly),
  );

  it.effect("the transaction that executes a Safe is held, and the Safe as a signer is not", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: [alice.address] });
      const transaction = yield* Safe.sign(yield* Safe.prepare(safe, [{ to: nobody, value: 0n }]));
      tooHigh(yield* Effect.flip(Safe.execute(transaction).pipe(Tx.maxFee(10n ** 9n))));
      const maxFee = ether / 4_000n;
      const pending = yield* Safe.execute(transaction).pipe(Tx.maxFee(maxFee));
      const [fields] = (pending as Tx.Transactions).fields!;
      assert.isTrue(fields!.gas! * fields!.maxFeePerGas! <= maxFee);
      yield* Tx.wait(pending);
    }).pipe(Effect.provide(signerOf(alice)), quickly),
  );
});
