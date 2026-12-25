import { assert, describe, it } from "@effect/vitest";
import { Context, Effect, Layer, Redacted } from "effect";
import * as Secp256k1 from "../../../src/crypto/Secp256k1.ts";
import { type Hex, Signer, SignOnly } from "../../../src/index.ts";
import { accounts, compact, ok } from "../../crypto/keys.ts";
import * as Fixtures from "../../crypto/typedData.fixtures.ts";
import {
  alice as held,
  asked,
  gives,
  on,
  refuses,
  tagged,
  wallet as scripted,
  wire,
} from "../wallet/scripted.ts";

const [alice, bob] = accounts as [(typeof accounts)[number], (typeof accounts)[number]];
const keyOf = (account: typeof alice) => Redacted.make(account.hex);

/** What a KMS answers for a key: the 64 bytes of a signature, with no parity. */
const kms = (account: typeof alice) => (digest: Hex.Hex) =>
  Effect.succeed(compact(ok(Secp256k1.sign(digest, account.key))));

/** An account that signs messages and typed data with `key`, and holds `address`. */
const device = (address: typeof alice.address, key: typeof alice) => ({
  address,
  signMessage: (message: Hex.Hex) =>
    Effect.promise(() => key.viem.signMessage({ message: { raw: message } })),
  signTypedData: (data: Signer.TypedData) =>
    Effect.promise(() => key.viem.signTypedData(data as never)),
});

/** What viem's account of the same key signs: the message, and the permit. */
const viemOf = (account: typeof alice) =>
  Effect.all({
    message: Effect.promise(() => account.viem.signMessage({ message: "hello" })),
    typed: Effect.promise(() => account.viem.signTypedData(Fixtures.permit as never)),
  });

/** A message and the permit, signed by the signer in context. */
const signed = Effect.all({
  message: Signer.signMessage("hello"),
  typed: Signer.signTypedData(Fixtures.permit),
});

describe("SignOnly: a signer that signs and sends nothing", () => {
  it.effect("privateKey signs as viem's account does, with no node", () =>
    Effect.gen(function* () {
      const Key = SignOnly.privateKey(keyOf(alice));
      assert.deepStrictEqual(yield* signed.pipe(Effect.provide(Key)), yield* viemOf(alice));
      assert.deepStrictEqual(yield* Signer.accounts.pipe(Effect.provide(Key)), [alice.address]);
      assert.strictEqual(yield* Signer.address.pipe(Effect.provide(Key)), alice.address);
    }),
  );

  it.effect("privateKey signs for its account alone, and fails to be built with no key", () =>
    Effect.gen(function* () {
      const Key = SignOnly.privateKey(keyOf(alice));
      const other = Signer.signMessage("hello", { from: bob.address });
      const error = yield* Effect.flip(other.pipe(Effect.provide(Key)));
      assert.strictEqual(tagged(error), "SignerError Unauthorized");
      const NoKey = SignOnly.privateKey(Redacted.make("not a key"));
      const broken = yield* Effect.flip(Signer.accounts.pipe(Effect.provide(NoKey)));
      assert.strictEqual(tagged(broken), "SignerError InvalidKey");
      assert.notInclude(broken.message, "not a key");
    }),
  );

  it.effect("fromSign signs the digest it is given, and checks what comes back", () =>
    Effect.gen(function* () {
      const seen: Array<Hex.Hex> = [];
      const Kms = SignOnly.fromSign({
        address: alice.address,
        sign: (digest) =>
          Effect.tap(kms(alice)(digest), () => Effect.sync(() => seen.push(digest))),
      });
      assert.deepStrictEqual(yield* signed.pipe(Effect.provide(Kms)), yield* viemOf(alice));
      // one digest per signature: the message's, then the permit's
      assert.strictEqual(seen.length, 2);
      // a KMS that signs with another key is refused: the signature does not recover the address
      const Wrong = SignOnly.fromSign({ address: alice.address, sign: kms(bob) });
      const error = yield* Effect.flip(Signer.signMessage("hello").pipe(Effect.provide(Wrong)));
      assert.strictEqual(tagged(error), "SignerError InvalidKey");
    }),
  );

  it.effect("make asks the account, and checks what it answers", () =>
    Effect.gen(function* () {
      const Device = SignOnly.make(device(alice.address, alice));
      assert.deepStrictEqual(yield* signed.pipe(Effect.provide(Device)), yield* viemOf(alice));
      // a device that signs with another key is refused, for messages and for typed data
      const Wrong = SignOnly.make(device(alice.address, bob));
      const message = yield* Effect.flip(Signer.signMessage("hello").pipe(Effect.provide(Wrong)));
      assert.strictEqual(tagged(message), "SignerError InvalidKey");
      const typed = yield* Effect.flip(
        Signer.signTypedData(Fixtures.permit).pipe(Effect.provide(Wrong)),
      );
      assert.strictEqual(tagged(typed), "SignerError InvalidKey");
    }),
  );

  it.effect("make calls the account's methods on it: they may use `this`", () =>
    Effect.gen(function* () {
      class Device {
        readonly address = alice.address;
        readonly key = alice;
        signMessage(message: Hex.Hex) {
          return Effect.promise(() => this.key.viem.signMessage({ message: { raw: message } }));
        }
        signTypedData(data: Signer.TypedData) {
          return Effect.promise(() => this.key.viem.signTypedData(data as never));
        }
      }
      const Held = SignOnly.make(new Device());
      assert.deepStrictEqual(yield* signed.pipe(Effect.provide(Held)), yield* viemOf(alice));
    }),
  );

  it.effect("a layer of Signer.* provides both services, and a layer of SignOnly.* one", () =>
    Effect.gen(function* () {
      const both = yield* Layer.build(Signer.privateKey(keyOf(alice)));
      assert.isDefined(Context.getOrUndefined(both, Signer.Signer));
      assert.isDefined(Context.getOrUndefined(both, Signer.Sender));
      const one = yield* Layer.build(SignOnly.privateKey(keyOf(alice)));
      assert.isDefined(Context.getOrUndefined(one, Signer.Signer));
      assert.isUndefined(Context.getOrUndefined(one, Signer.Sender));
    }).pipe(Effect.scoped),
  );
});

describe("SignOnly.wallet", () => {
  const SIGNATURE = `0x${"5e".repeat(65)}` as Hex.Hex;

  it.effect("signs a message with personal_sign, and typed data with eth_signTypedData_v4", () =>
    Effect.gen(function* () {
      const { provider } = on(1, {
        eth_accounts: gives([wire.alice]),
        personal_sign: gives(SIGNATURE),
        eth_signTypedData_v4: gives(SIGNATURE),
      });
      const Wallet = SignOnly.wallet(provider);
      const done = yield* Effect.gen(function* () {
        const from = yield* Signer.address;
        return {
          from,
          message: yield* Signer.signMessage("hello", { from }),
          typed: yield* Signer.signTypedData(Fixtures.permit, { from }),
        };
      }).pipe(Effect.provide(Wallet));
      assert.deepStrictEqual(done, { from: held, message: SIGNATURE, typed: SIGNATURE });
      // the permit is for chain 1: the wallet is asked its chain first. Nothing else is asked
      assert.deepStrictEqual(asked(provider), [
        "eth_accounts",
        "personal_sign",
        "eth_chainId",
        "eth_signTypedData_v4",
      ]);
    }),
  );

  it.effect("brings the wallet to the chain of typed data, or fails, as onWrongChain says", () =>
    Effect.gen(function* () {
      const answers = { eth_signTypedData_v4: gives(SIGNATURE) };
      const switching = on(10, answers);
      const sign = Signer.signTypedData(Fixtures.permit, { from: bob.address });
      yield* sign.pipe(Effect.provide(SignOnly.wallet(switching.provider)));
      assert.strictEqual(switching.state.chainId, 1);
      const strict = on(10, answers);
      const refused = yield* Effect.flip(
        sign.pipe(Effect.provide(SignOnly.wallet(strict.provider, { onWrongChain: "fail" }))),
      );
      assert.strictEqual(tagged(refused), "SignerError ChainMismatch");
      assert.notInclude(asked(strict.provider), "eth_signTypedData_v4");
    }),
  );

  it.effect("fails as Signer.wallet does when the user refuses", () =>
    Effect.gen(function* () {
      const provider = scripted({ personal_sign: refuses(4001) });
      const error = yield* Effect.flip(
        Signer.signMessage("hello", { from: alice.address }).pipe(
          Effect.provide(SignOnly.wallet(provider)),
        ),
      );
      assert.strictEqual(tagged(error), "SignerRejected");
    }),
  );

  it.effect("listens to nothing that capabilities need, and asks for none", () =>
    Effect.gen(function* () {
      const provider = scripted({ eth_accounts: gives([wire.alice]) });
      yield* Effect.gen(function* () {
        yield* Signer.accounts;
        // the wallet signer of Signer.wallet forgets capabilities on accountsChanged
        assert.strictEqual(provider.listenerCount("accountsChanged"), 0);
      }).pipe(Effect.provide(SignOnly.wallet(provider)));
      assert.notInclude(asked(provider), "wallet_getCapabilities");
      // the same wallet, as a signer that sends, does listen
      yield* Effect.gen(function* () {
        yield* Signer.accounts;
        assert.strictEqual(provider.listenerCount("accountsChanged"), 1);
      }).pipe(Effect.provide(Signer.wallet(provider)));
    }),
  );
});
