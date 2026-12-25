import { describe, expectTypeOf, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import {
  Address,
  type Call,
  type Connection,
  type Hex,
  Signer,
  SignOnly,
  type Transport,
  Tx,
} from "../../../src/index.ts";
import type * as Receipt from "../../../src/rpc/shapes/chain/Receipt.ts";
import { MockProvider } from "../../../src/testing.ts";

// Values that are never read: the layers and the effects built from them are never run.
const key = Redacted.make("never read");
const never = () => Effect.die("never asked");
const provider = MockProvider.make([]);
const call = {} as Call.Call<unknown, never>;
const Node = Layer.empty as unknown as Layer.Layer<Transport.Transport>;
const account: SignOnly.Account = {
  address: Address.zero,
  signMessage: never,
  signTypedData: never,
};

// The assertions are checked by `vp check`.
describe("types of the signers that only sign", () => {
  it("each provides what signs and not what sends, and fails and needs as its Signer.* twin does", () => {
    type Signs = Signer.Signer | Signer.Authorizer;
    // what signs any digest says so: a key and a KMS, and neither an account nor a wallet
    expectTypeOf(SignOnly.privateKey(key)).toEqualTypeOf<
      Layer.Layer<Signs | Signer.Digests, Signer.Error>
    >();
    const kms = SignOnly.fromSign({
      address: Address.zero,
      sign: (digest) => Effect.succeed(digest),
    });
    expectTypeOf(kms).toEqualTypeOf<Layer.Layer<Signs | Signer.Digests>>();
    // an account, by what it signs: an authorization too, or not
    expectTypeOf(SignOnly.make(account)).toEqualTypeOf<Layer.Layer<Signer.Signer>>();
    const authorizing = SignOnly.make({ ...account, signAuthorization: never });
    expectTypeOf(authorizing).toEqualTypeOf<Layer.Layer<Signs>>();
    expectTypeOf(SignOnly.wallet(provider)).toEqualTypeOf<Layer.Layer<Signer.Signer>>();
    expectTypeOf(SignOnly.connected()).toEqualTypeOf<
      Layer.Layer<Signer.Signer, never, Connection.Connection>
    >();
  });

  it("takes what its Signer.* twin takes, less what sends", () => {
    // @ts-expect-error a private key is never a plain string
    void SignOnly.privateKey("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
    // @ts-expect-error nonces are for what sends
    void SignOnly.privateKey(key, { nonces: Signer.Nonces.serial });
    expectTypeOf(SignOnly.wallet).toBeCallableWith(provider, { onWrongChain: "fail" });
    // @ts-expect-error capabilities are asked by what sends
    void SignOnly.wallet(provider, { capabilitiesRequestTimeout: "1 second" });
    expectTypeOf(SignOnly.connected).toBeCallableWith({ onWrongChain: "switch" });
    // an account of Signer.make signs messages too: it is an account of SignOnly.make
    const full: Signer.Account = { ...account, signTransaction: never };
    expectTypeOf(SignOnly.make).toBeCallableWith(full);
    expectTypeOf<SignOnly.Account["signMessage"]>().toEqualTypeOf<
      (message: Hex.Hex) => Effect.Effect<Hex.Hex, Signer.Rejected | Signer.Error>
    >();
  });

  it("is enough to sign, and a program that signs needs nothing more", () => {
    const signIn = Effect.gen(function* () {
      const from = yield* Signer.address;
      return yield* Signer.signMessage(`${from} signs in`, { from });
    });
    expectTypeOf(signIn).toEqualTypeOf<
      Effect.Effect<Hex.Hex, Signer.Rejected | Signer.Error, Signer.Signer>
    >();
    const ready: Effect.Effect<Hex.Hex, Signer.Rejected | Signer.Error, never> = signIn.pipe(
      Effect.provide(SignOnly.privateKey(key)),
    );
    void ready;
  });

  it("does not send: Signer.Sender is still required, and nothing fails at run time", () => {
    const sent = Tx.send(call).pipe(Effect.provide(Layer.merge(SignOnly.privateKey(key), Node)));
    expectTypeOf(sent).toEqualTypeOf<
      Effect.Effect<Receipt.Receipt, Tx.Failure<never> | Signer.Error, Signer.Sender>
    >();
    // @ts-expect-error a signer that only signs is not a signer that sends
    const asSender: Layer.Layer<Signer.Sender, Signer.Error> = SignOnly.privateKey(key);
    // @ts-expect-error nor is the wallet that only signs
    const walletSender: Layer.Layer<Signer.Sender> = SignOnly.wallet(provider);
    void [asSender, walletSender];
  });

  it("one layer of Signer.* gives both, so a program that signs and sends needs only a node", () => {
    const asSigner: Layer.Layer<Signer.Signer, Signer.Error> = Signer.privateKey(key);
    void asSigner;
    const both = Effect.gen(function* () {
      yield* Signer.signMessage("hello");
      return yield* Tx.send(call);
    });
    expectTypeOf(both).toEqualTypeOf<
      Effect.Effect<
        Receipt.Receipt,
        Signer.Rejected | Signer.Error | Tx.Failure<never>,
        Signer.Signer | Signer.Sender | Transport.Transport
      >
    >();
    const provided = both.pipe(Effect.provide(Signer.privateKey(key)));
    expectTypeOf(provided).toEqualTypeOf<
      Effect.Effect<
        Receipt.Receipt,
        Signer.Rejected | Signer.Error | Tx.Failure<never>,
        Transport.Transport
      >
    >();
  });

  it("a custom signer that only signs has three members", () => {
    const custom = Layer.succeed(Signer.Signer)({
      accounts: Effect.succeed([Address.zero]),
      signMessage: never,
      signTypedData: never,
    });
    expectTypeOf(custom).toEqualTypeOf<Layer.Layer<Signer.Signer>>();
  });
});
