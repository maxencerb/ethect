import { generateKeyPairSync } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { assert } from "@effect/vitest";
import { Config, ConfigProvider, Effect, Layer, Redacted } from "effect";
import { Keystore, Signer, type Transport, Tx } from "../../src/index.ts";
import { Eth } from "../../src/rpc.ts";
import { anvil } from "../harness/anvil.ts";
import { programs } from "../harness/page.ts";
import { alice, keyOf } from "../signer/local/kit.ts";
import { quickly } from "../tx/kit.ts";

// The files of `guides/keys`, taken from the page. The keys and the phrase are the ones anvil
// publishes. `deployer.ts` asks a person for a password: only what it does with it is run here.

interface Guide {
  readonly Key: Layer.Layer<
    Signer.Signer | Signer.Sender,
    { readonly _tag: string; readonly message: string },
    Transport.Transport
  >;
}

const keyOfPage = (file: string) =>
  Effect.map(
    programs<Guide>("guides/keys", [file], undefined, {}, (code) =>
      code.replace(
        `"@ethect/core/mnemonic/english"`,
        `"../../../src/mnemonic/wordlists/english.ts"`,
      ),
    ),
    ({ Key }) => Key,
  );

const environment = (variables: Record<string, string>) =>
  Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(variables)));

const words = "test test test test test test test test test test test junk";

/** A KMS that holds a key and gives what OpenSSL would: DER, for the signature and the public key. */
const kmsOf = (key: Uint8Array) => {
  // what comes before the 65 bytes of a public key on secp256k1, in DER
  const header = Buffer.from("3056301006072a8648ce3d020106052b8104000a034200", "hex");
  return {
    publicKey: async () => new Uint8Array([...header, ...secp256k1.getPublicKey(key, false)]),
    sign: async (digest: Uint8Array) =>
      secp256k1.sign(digest, key, { prehash: false, format: "der" }),
  };
};

/** Gives the page the client it only declares, for as long as the scope. */
const withKms = (kms: unknown) =>
  Effect.acquireRelease(
    Effect.sync(() => Object.assign(globalThis, { kms })),
    () => Effect.sync(() => Reflect.deleteProperty(globalThis, "kms")),
  );

anvil("guides/keys", (it) => {
  it.effect("phrase.ts: the first account funds the second, which sends back", () =>
    Effect.gen(function* () {
      const Key = yield* keyOfPage("phrase.ts");
      const [alice, bob] = yield* Eth.accounts();
      const before = yield* Eth.getBalance(bob!, "latest");
      const receipt = yield* Effect.gen(function* () {
        const [first, second] = yield* Signer.accounts;
        yield* Tx.send({ to: second!, value: 10n ** 16n });
        return yield* Tx.send({ to: first!, value: 10n ** 15n }, { from: second! });
      }).pipe(Effect.provide(Key), environment({ MNEMONIC: words }));
      assert.strictEqual(receipt.from, bob);
      assert.strictEqual(receipt.to, alice);
      const spent = 10n ** 15n + receipt.gasUsed * receipt.effectiveGasPrice!;
      assert.strictEqual(yield* Eth.getBalance(bob!, "latest"), before + 10n ** 16n - spent);
    }).pipe(quickly),
  );

  it.effect("phrase.ts: a word with a mistake is named by its place, and not shown", () =>
    Effect.gen(function* () {
      const Key = yield* keyOfPage("phrase.ts");
      const failure = yield* Signer.accounts.pipe(
        Effect.provide(Key),
        environment({ MNEMONIC: words.replace("test test test", "test test tset") }),
        Effect.flip,
      );
      assert.strictEqual(failure._tag, "MnemonicError");
      assert.strictEqual(failure.message, "Word 3 of 12 is not in the English word list");
    }),
  );

  it.effect("treasury.ts: the KMS signs a transfer, and the program never has its key", () =>
    Effect.gen(function* () {
      yield* withKms(kmsOf(alice.key));
      const Key = yield* keyOfPage("treasury.ts");
      const to = (yield* Eth.accounts())[1]!;
      const receipt = yield* Tx.send({ to, value: 1n }).pipe(Effect.provide(Key));
      assert.strictEqual(receipt.status, "success");
      assert.strictEqual(receipt.from, alice.address);

      // a key on another curve is no account: nothing is signed
      const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).publicKey;
      yield* withKms({
        publicKey: async () => new Uint8Array(other.export({ type: "spki", format: "der" })),
        sign: () => assert.fail("it was asked to sign"),
      });
      const failed = yield* Tx.send({ to, value: 1n }).pipe(Effect.provide(Key), Effect.exit);
      assert.strictEqual(failed._tag, "Failure");

      // a KMS that refuses to sign is a failure of the signer, and nothing is sent
      const count = yield* Eth.getTransactionCount(alice.address, "pending");
      yield* withKms({
        ...kmsOf(alice.key),
        sign: () => Promise.reject(new Error("AccessDenied")),
      });
      const refused = yield* Tx.send({ to, value: 1n }).pipe(Effect.provide(Key), Effect.flip);
      assert.include(refused.message, "The KMS did not sign");
      assert.strictEqual(yield* Eth.getTransactionCount(alice.address, "pending"), count);
    }).pipe(quickly),
  );

  it.effect("deployer.ts: the key of the file signs, and a wrong password opens nothing", () =>
    Effect.gen(function* () {
      const file = yield* Keystore.encrypt(keyOf(alice), Redacted.make("a password"));
      const open = (password: string) =>
        Layer.unwrap(
          Effect.map(Keystore.decrypt(file, Redacted.make(password)), (key) =>
            Signer.privateKey(key),
          ),
        );
      const me = yield* Signer.address.pipe(Effect.provide(open("a password")));
      assert.strictEqual(me, alice.address);
      const wrong = yield* Signer.address.pipe(Effect.provide(open("another")), Effect.flip);
      assert(wrong._tag === "KeystoreError", wrong._tag);
      assert.strictEqual(wrong.reason._tag, "WrongPassword");
    }),
  );

  it.effect("phrase.ts: a variable that is not set is a ConfigError, and is named", () =>
    Effect.gen(function* () {
      const Key = yield* keyOfPage("phrase.ts");
      const failure = yield* Signer.address.pipe(Effect.provide(Key), environment({}), Effect.flip);
      assert.strictEqual(failure._tag, "ConfigError");
      assert.include(failure.message, "MNEMONIC");
    }),
  );

  it.effect.each([
    { variables: {}, reason: "MissingKey" },
    { variables: { PRIVATE_KEY: "" }, reason: "MissingKey" },
    { variables: { PRIVATE_KEY: "0xnot-a-key-but-a-secret" }, reason: "InvalidKey" },
  ])("a variable that has no key: $reason, and its value is not said", ({ variables, reason }) =>
    Effect.gen(function* () {
      const failure = yield* Signer.address.pipe(
        Effect.provide(Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY"))),
        environment(variables as Record<string, string>),
        Effect.flip,
      );
      assert.strictEqual(failure._tag, "SignerError");
      assert.strictEqual(failure.reason._tag, reason);
      assert.include(failure.message, "PRIVATE_KEY");
      assert.notInclude(failure.message, "not-a-key");
    }),
  );
});
