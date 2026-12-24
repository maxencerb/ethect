import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { Address, Signer, Transport, Tx } from "../../src/index.ts";

/** What this test never calls: reaching it is a defect. */
const unused = (name: string): Effect.Effect<never> =>
  Effect.die(new Error(`${name} is not called by this test`));

const alice = `0x${"a1".repeat(20)}` as Address.Address;
const bob = `0x${"b0".repeat(20)}` as Address.Address;
const smart = `0x${"5a".repeat(20)}` as Address.Address;

/** A signer that only holds accounts: everything else is not called here. */
const signerOf = (accounts: ReadonlyArray<Address.Address>) =>
  Signer.Signer.of({
    accounts: Effect.succeed(accounts),
    signMessage: () => unused("signMessage"),
    signTypedData: () => unused("signTypedData"),
  });

/** A sender that only holds accounts. */
const senderOf = (accounts: ReadonlyArray<Address.Address>) =>
  Signer.Sender.of({
    accounts: Effect.succeed(accounts),
    capabilities: () => unused("capabilities"),
    submit: () => unused("submit"),
    replace: () => unused("replace"),
    status: () => unused("status"),
    signTransaction: () => unused("signTransaction"),
  });

const holding = (accounts: ReadonlyArray<Address.Address>) =>
  Effect.provideService(Signer.Signer, signerOf(accounts));

/** A custom signer whose owner's key signs, and whose smart account sends. */
const OwnerOfSmart = Layer.merge(
  Layer.succeed(Signer.Signer)(signerOf([alice])),
  Layer.succeed(Signer.Sender)(senderOf([smart])),
);

/** A node that says it is on chain 1, and nothing else. */
const onMainnet = Effect.provideService(
  Transport.Transport,
  Transport.Transport.of({
    request: (method) =>
      method === "eth_chainId" ? Effect.succeed("0x1") : unused(`the node's ${method}`),
  }),
);

describe("Signer", () => {
  it.effect("accounts are those of the signer in context", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* holding([alice, bob])(Signer.accounts), [alice, bob]);
    }),
  );

  it.effect("address is the first account", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* holding([alice, bob])(Signer.address), alice);
    }),
  );

  it.effect("address fails as a value when the signer holds no account", () =>
    Effect.gen(function* () {
      const error = yield* holding([])(Effect.flip(Signer.address));
      assert.strictEqual(error._tag, "SignerError");
      assert.strictEqual(error.reason._tag, "Unauthorized");
      assert.strictEqual(error.message, "The signer holds no account");
    }),
  );

  it.effect("what sends has accounts of its own: a smart account, signed for by its owner", () =>
    Effect.gen(function* () {
      // a transaction is sent from the first account of the sender
      const [step] = yield* Tx.plan({ to: bob, value: 1n }).pipe(onMainnet);
      assert.strictEqual(step?.from, smart);
      // a message is signed by the first account of the signer
      assert.strictEqual(yield* Signer.address, alice);
      assert.deepStrictEqual(yield* Signer.accounts, [alice]);
    }).pipe(Effect.provide(OwnerOfSmart)),
  );
});
