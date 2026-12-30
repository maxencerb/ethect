import { assert } from "@effect/vitest";
import { Effect, Layer, type Scope } from "effect";
import { SmartAccount } from "../../src/erc4337.ts";
import { type Call, Signer, type Transport, Tx } from "../../src/index.ts";
import { Anvil } from "../../src/rpc.ts";
import { Safe, SafeQueue } from "../../src/safe.ts";
import { type AnvilNode, TestBundler, TestPaymaster, TestWallet } from "../../src/testing.ts";
import { Batching, deployed } from "../delegation/kit.ts";
import { ether, key, Mine, setup } from "../erc4337/kit.ts";
import { anvil } from "../harness/anvil.ts";
import * as Safes from "../harness/safes.ts";
import { alice, bob, carol, nobody, signerOf } from "../safe/owners.ts";
import { quickly } from "./kit.ts";

// The table "What each signer can do" of `guides/transactions`: each of its cells is a line here, but
// for those of `Tx.sendOnce`, which `onceSenders.anvil.test.ts` holds. A new sender is a new column.

const gwei = 10n ** 9n;
const pay = (value: bigint): Call.Encoded => ({ to: nobody, data: "0x", value });
const two = [pay(1n), pay(2n)];
const fees = { maxFeePerGas: 50n * gwei, maxPriorityFeePerGas: gwei };

type Asking<A> = Effect.Effect<
  A,
  Tx.Failure<never> | Tx.OnceError,
  Signer.Sender | Transport.Transport
>;

/** How it ended, in the words of the table. */
const said = <A>(asking: Asking<A>) =>
  Effect.match(asking, {
    onSuccess: () => "yes",
    onFailure: (error) =>
      error._tag === "TxUnsupported" || error._tag === "SignerError"
        ? `${error._tag} ${error.reason._tag}`
        : `${error._tag}: ${error.message}`,
  });

/** The same, and whether the rule of the program was asked for the fees. */
const ruled = (options?: Tx.SubmitOptions) =>
  Effect.gen(function* () {
    let isAsked = false;
    const sent = yield* said(Tx.submit(pay(1n), options)).pipe(
      Effect.provideService(Tx.Fees, () => {
        isAsked = true;
        return fees;
      }),
    );
    return `${sent}, the rule ${isAsked ? "used" : "not used"}`;
  });

/** What takes the place of a payment that is in no block yet. */
const replaced = (replace: typeof Tx.cancel, calls: ReadonlyArray<Call.Encoded>) =>
  Effect.gen(function* () {
    yield* Anvil.setAutomine(false);
    const pending = yield* Tx.submit(calls);
    const answer = yield* said(replace(pending));
    yield* Anvil.setAutomine(true);
    yield* Anvil.mine();
    return answer;
  });

const asked = {
  "several calls in one": said(Tx.submit(two, { batch: "atomic" })),
  maxGasPrice: said(Tx.submit(pay(1n), { maxGasPrice: 100n * gwei })),
  "a maxGasPrice that is too low": said(Tx.submit(pay(1n), { maxGasPrice: 1n })),
  maxFee: said(Tx.submit(pay(1n), { maxFee: ether / 10n })),
  "a maxFee that is too low": said(Tx.submit(pay(1n), { maxFee: 1n })),
  "a maxFee below `fields`": said(
    Tx.submit(pay(1n), { maxFee: 21_000n * 49n * gwei, fields: fees }),
  ),
  "a maxGasPrice below `fields`": said(
    Tx.submit(pay(1n), { maxGasPrice: 10n * gwei, fields: fees }),
  ),
  "Tx.Fees": ruled(),
  "Tx.Fees and `fields`": ruled({ fields: fees }),
  paymasterService: said(
    Tx.submit(pay(1n), {
      capabilities: { paymasterService: { url: "https://paymaster.example" } },
    }),
  ),
  signTransaction: said(Signer.signTransaction(pay(1n))),
  "Tx.speedUp": replaced(Tx.speedUp, [pay(1n)]),
  "Tx.cancel": replaced(Tx.cancel, [pay(1n)]),
  // last: what goes there waits for the nonces before it
  "a nonce in `fields`": said(Tx.submit(pay(1n), { fields: { nonce: 1_000 } })),
};

type Around = Transport.Transport | Call.Reader | AnvilNode.AnvilNode | Layer.Success<typeof Kept>;
type Column = Readonly<Record<keyof typeof asked, string>>;

const Kept = Layer.merge(SafeQueue.memory, TestBundler.layer());

const local: Column = {
  "several calls in one": "TxUnsupported Atomic",
  maxGasPrice: "yes",
  "a maxGasPrice that is too low": "SignerError GasPriceTooHigh",
  "a maxGasPrice below `fields`": "SignerError GasPriceTooHigh",
  maxFee: "yes",
  "a maxFee that is too low": "SignerError FeeTooHigh",
  "a maxFee below `fields`": "SignerError FeeTooHigh",
  "Tx.Fees": "yes, the rule used",
  "Tx.Fees and `fields`": "yes, the rule not used",
  paymasterService: "TxUnsupported Capability",
  signTransaction: "yes",
  "Tx.speedUp": "yes",
  "Tx.cancel": "yes",
  "a nonce in `fields`": "yes",
};
/** What picks no fee of its own, and sends in its own way. */
const other = {
  maxGasPrice: "TxUnsupported Signing",
  "a maxGasPrice that is too low": "TxUnsupported Signing",
  "a maxGasPrice below `fields`": "TxUnsupported Signing",
  maxFee: "TxUnsupported Signing",
  "a maxFee that is too low": "TxUnsupported Signing",
  "a maxFee below `fields`": "TxUnsupported Signing",
  paymasterService: "TxUnsupported Capability",
  signTransaction: "TxUnsupported Signing",
  "Tx.speedUp": "TxUnsupported Replacement",
  "Tx.cancel": "TxUnsupported Replacement",
} as const;

const extension = (atomic: "supported" | "unsupported") =>
  Effect.map(
    TestWallet.make({ accounts: [alice.address], permitted: true, atomic }),
    ({ provider }) => Signer.wallet(provider),
  );

interface Row {
  readonly made: Effect.Effect<
    Layer.Layer<Signer.Signer | Signer.Sender, unknown, Around>,
    unknown,
    Around | Scope.Scope
  >;
  readonly can: Column;
}

const signers: Readonly<Record<string, Row>> = {
  "a key": { made: Effect.succeed(signerOf(alice)), can: local },
  "a key that batches": {
    made: Effect.as(deployed, Batching),
    can: { ...local, "several calls in one": "yes" },
  },
  "a wallet that batches": {
    made: extension("supported"),
    can: {
      ...other,
      "several calls in one": "yes",
      "Tx.Fees": "yes, the rule not used",
      "Tx.Fees and `fields`": "yes, the rule not used",
      "a nonce in `fields`": "yes",
    },
  },
  "a wallet that does not": {
    made: extension("unsupported"),
    can: {
      ...other,
      "several calls in one": "TxUnsupported Atomic",
      "Tx.Fees": "yes, the rule not used",
      "Tx.Fees and `fields`": "yes, the rule not used",
      paymasterService: "TxUnsupported Atomic",
      "a nonce in `fields`": "yes",
    },
  },
  "a Safe": {
    made: Effect.map(Safes.make({ owners: [alice.address] }), ({ safe }) =>
      Layer.provide(Safe.signer(safe), signerOf(alice)),
    ),
    can: {
      ...other,
      "several calls in one": "yes",
      // the key of its owner executes, as any key does
      "Tx.Fees": "yes, the rule used",
      "Tx.Fees and `fields`": "TxUnsupported Signing, the rule not used",
      "a nonce in `fields`": "yes",
    },
  },
  "a smart account": {
    made: Effect.gen(function* () {
      yield* setup;
      const me = yield* Effect.provide(Signer.address, Mine());
      yield* Anvil.setBalance(me, ether);
      return Mine();
    }),
    can: {
      ...local,
      ...other,
      "several calls in one": "yes",
      maxGasPrice: "yes",
      "a maxGasPrice that is too low": "SignerError GasPriceTooHigh",
      "a maxGasPrice below `fields`": "SignerError GasPriceTooHigh",
      maxFee: "yes",
      "a maxFee that is too low": "SignerError FeeTooHigh",
      "a maxFee below `fields`": "SignerError FeeTooHigh",
      "Tx.Fees": "yes, the rule not used",
      "a nonce in `fields`": "TxUnsupported Signing",
    },
  },
};

anvil("What each signer can do", (it) => {
  for (const [name, { can, made }] of Object.entries(signers)) {
    it.effect(name, () =>
      Effect.gen(function* () {
        const answers = yield* Effect.provide(Effect.all(asked), yield* made);
        assert.deepStrictEqual(answers, can);
      }).pipe(quickly, Effect.scoped, Effect.provide(Kept)),
    );
  }

  it.effect("a key that batches cancels no transaction in which it delegates", () =>
    Effect.gen(function* () {
      yield* deployed;
      const cancelled = replaced(Tx.cancel, two);
      const [first, second] = yield* Effect.all([cancelled, cancelled]).pipe(
        Effect.provide(Batching),
      );
      assert.deepStrictEqual([first, second], ["TxUnsupported Replacement", "yes"]);
    }).pipe(quickly),
  );

  it.effect("somebody else pays for a Safe: whoever executes", () =>
    Effect.gen(function* () {
      const { safe } = yield* Safes.make({ owners: [alice.address] });
      yield* Anvil.setBalance(alice.address, 0n);
      const Owner = Layer.effect(Signer.Signer)(Signer.Signer).pipe(Layer.provide(signerOf(alice)));
      const Payer = Layer.effect(Signer.Sender)(Signer.Sender).pipe(Layer.provide(signerOf(carol)));
      yield* Tx.send(pay(1n)).pipe(
        Effect.provide(Safe.signer(safe).pipe(Layer.provide([Owner, Payer]))),
      );
    }).pipe(quickly, Effect.provide(Kept)),
  );

  it.effect("somebody else pays for a smart account: a paymaster", () =>
    Effect.gen(function* () {
      yield* setup;
      const Sponsored = SmartAccount.sponsored(SmartAccount.coinbase()).pipe(
        Layer.provide([Signer.privateKey(key(0)), TestPaymaster.layer()]),
      );
      yield* Tx.send({ to: bob.address, data: "0x", value: 0n }).pipe(Effect.provide(Sponsored));
    }).pipe(quickly, Effect.provide(Kept)),
  );
});
