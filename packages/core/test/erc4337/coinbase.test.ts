/** What an account of Coinbase Smart Wallet is made of is checked before it has an address. */
import { assert, describe, it } from "@effect/vitest";
import { p256 } from "@noble/curves/nist.js";
import { Effect, Layer } from "effect";
import { anvil } from "../../src/chains.ts";
import { Bundler, Passkey, SmartAccount, UserOperation } from "../../src/erc4337.ts";
import { type Eip1193, type Hash, Hex, Signer, Transport } from "../../src/index.ts";
import { isPoint } from "../../src/erc4337/passkey/webauthn.ts";
import { TestPasskey } from "../../src/testing.ts";
import { accounts } from "../crypto/keys.ts";
import { bob, key } from "./kit.ts";

const upper = (hex: Hex.Hex): Hex.Hex => `0x${hex.slice(2).toUpperCase()}`;
const chainId = 31337;
const message = Hex.fromUtf8("hello");

const refused = <A, R>(account: Effect.Effect<A, Signer.Error, R>) =>
  Effect.map(Effect.flip(account), (error) => error.message);

const at = <R>(account: Effect.Effect<SmartAccount.SmartAccount, Signer.Error, R>) =>
  Effect.map(account, ({ address }) => address);

describe("The owners of an account", () => {
  it.effect("are what somebody can sign for", () =>
    Effect.gen(function* () {
      const credential = yield* Passkey.create({ name: "Ada" });
      const { publicKey } = credential;
      const off = `0x${"11".repeat(64)}` as const;
      const swapped = Hex.concat([`0x${publicKey.slice(66)}`, `0x${publicKey.slice(2, 66)}`]);
      for (const wrong of [off, swapped, Hex.concat(["0x04", publicKey]), "0x"] as const) {
        const said = `The public key of the passkey ${credential.id} is no point of the P-256 curve (x then y, 64 bytes): nobody could sign for the account`;
        const one = { ...credential, publicKey: wrong };
        assert.strictEqual(yield* refused(SmartAccount.coinbasePasskey(one)), said);
        assert.strictEqual(
          yield* refused(SmartAccount.coinbasePasskey(credential, { owners: [credential, one] })),
          said,
        );
      }
      const short = SmartAccount.coinbasePasskey(credential, {
        owners: [credential, "0x1234" as never],
      });
      assert.include(yield* refused(short), "0x1234");
    }).pipe(Effect.provide(TestPasskey.layer())),
  );

  it.effect("are the same in upper case, and once each", () =>
    Effect.gen(function* () {
      const credential = yield* Passkey.create({ name: "Ada" });
      const written = { ...credential, publicKey: upper(credential.publicKey) };
      const { coinbase, coinbasePasskey } = SmartAccount;
      const usual = yield* at(coinbasePasskey(credential));
      assert.deepStrictEqual(
        [
          yield* at(coinbasePasskey(written)),
          yield* at(coinbasePasskey(credential, { owners: [written] })),
        ],
        [usual, usual],
      );
      const twice = "The same owner is twice in owners: the factory deploys no such account";
      const [alice] = accounts;
      assert.deepStrictEqual(
        [
          yield* refused(coinbasePasskey(credential, { owners: [credential, written] })),
          yield* refused(
            coinbase({ owners: [alice!.address, bob, upper(alice!.address) as never] }),
          ),
        ],
        [twice, twice],
      );
    }).pipe(Effect.provide([TestPasskey.layer(), Signer.privateKey(key(0))])),
  );

  it.effect("have a place that is a whole number", () =>
    Effect.gen(function* () {
      const existing = (ownerIndex: number) =>
        SmartAccount.coinbase({ existing: { address: bob, ownerIndex } });
      for (const wrong of [1.5, -1, Number.NaN, 2 ** 53]) {
        assert.strictEqual(
          yield* refused(existing(wrong)),
          `The ownerIndex of an owner is a whole number from 0, and this one is ${wrong}`,
        );
      }
      assert.strictEqual(yield* at(existing(3)), bob);
    }).pipe(Effect.provide(Signer.privateKey(key(0)))),
  );

  it("are on the curve when a library says so", () => {
    const written = (value: bigint) => value.toString(16).padStart(64, "0");
    for (let index = 0; index < 50; index++) {
      const { x, y } = p256.Point.fromBytes(p256.getPublicKey(p256.keygen().secretKey)).toAffine();
      assert.isTrue(isPoint(`0x${written(x)}${written(y)}`));
      assert.isFalse(isPoint(`0x${written(x)}${written(y ^ 1n)}`));
    }
  });
});

describe("What a passkey answers", () => {
  it.effect("is for what it was asked, and a signature", () =>
    Effect.gen(function* () {
      const real = yield* Passkey.Passkey;
      const credential = yield* Passkey.create({ name: "Ada" });
      const signing = (change: Passkey.Passkey["Service"]["sign"]) =>
        Effect.flatMap(SmartAccount.coinbasePasskey(credential), (account) =>
          account.signMessage(message, chainId),
        ).pipe(Effect.provide(Layer.succeed(Passkey.Passkey)({ ...real, sign: change })));
      const changed = (change: (assertion: Passkey.Assertion) => Partial<Passkey.Assertion>) =>
        signing((one, challenge) =>
          Effect.map(real.sign(one, challenge), (assertion) => ({
            ...assertion,
            ...change(assertion),
          })),
        );
      const other = `0x${"11".repeat(32)}` as Hash.Hash;
      const order = p256.Point.Fn.ORDER;
      const something = "The passkey signed something else than what it was asked to sign";
      const numbers = "The passkey answered with numbers that are no signature";
      const said = [
        [signing((one) => real.sign(one, other)), something],
        [changed(() => ({ clientDataJson: "" })), something],
        [
          changed(({ clientDataJson }) => ({
            clientDataJson: clientDataJson.replace("webauthn.get", "webauthn.create"),
          })),
          something,
        ],
        [changed(() => ({ r: 0n })), numbers],
        [changed(() => ({ s: 0n })), numbers],
        [changed(() => ({ r: order })), numbers],
        [changed(() => ({ s: order })), numbers],
      ] as const;
      for (const [asked, why] of said) {
        const error = yield* Effect.flip(asked);
        assert.strictEqual(error._tag, "SignerError");
        assert.include(error.message, why);
      }
      yield* signing(real.sign);
    }).pipe(Effect.provide(TestPasskey.layer())),
  );
});

describe("The gas of an account owned by a passkey", () => {
  it.effect("has room for the check of the passkey, which no estimate has", () =>
    Effect.gen(function* () {
      const limitFor = Effect.fnUntraced(function* (estimated: bigint) {
        const answers: Record<string, unknown> = {
          eth_chainId: "0x7a69",
          eth_getCode: "0x",
          eth_call: `0x${"00".repeat(32)}`,
          eth_estimateUserOperationGas: {
            preVerificationGas: "0x1",
            verificationGasLimit: `0x${estimated.toString(16)}`,
            callGasLimit: "0x1",
          },
        };
        const provider: Eip1193.Provider = {
          request: async ({ method }) => answers[method],
          on: () => {},
          removeListener: () => {},
        };
        const chain = anvil.pipe(Transport.eip1193(provider));
        const account = yield* SmartAccount.coinbasePasskey(yield* Passkey.create({ name: "Ada" }));
        const fees = { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n };
        const { verificationGasLimit } = yield* UserOperation.prepare(
          account,
          [{ to: bob, value: 1n }],
          { fees },
        ).pipe(Effect.provide([Bundler.layer(chain), Transport.layer(chain)]));
        return verificationGasLimit;
      });
      // the deployment, then the check without a precompile: 573,000 are needed
      assert.strictEqual(yield* limitFor(273_437n), 800_000n);
      // the deployment since Glamsterdam, then the check with the precompile: 953,825 are needed
      assert.strictEqual(yield* limitFor(944_823n), 959_823n);
    }).pipe(Effect.provide(TestPasskey.layer())),
  );
});
