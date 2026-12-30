import { describe, expectTypeOf, it } from "@effect/vitest";
import { type Context, Effect, Layer, Redacted } from "effect";
import type * as Transaction from "../../../src/crypto/Transaction.ts";
import {
  Abi,
  Address,
  type Call,
  type CodecError,
  type Hash,
  type Hex,
  Signer,
  SignOnly,
  type Transport,
  Tx,
} from "../../../src/index.ts";

import { type Authorization, Eth } from "../../../src/rpc.ts";

// Values that are never read: the layers and the effects built from them are never run.
const key = Redacted.make("never read");
const never = () => Effect.die("never asked");
const account: Signer.Account = {
  address: Address.zero,
  signTransaction: never,
  signMessage: never,
  signTypedData: never,
};
const authorizing: Signer.AuthorizingAccount = { ...account, signAuthorization: never };
const call = {} as Call.Call<unknown, never>;
type Local = Signer.Signer | Signer.Sender | Signer.Authorizer;
const remote = Layer.empty as unknown as Layer.Layer<
  Signer.Signer | Signer.Sender,
  "down",
  Transport.Transport
>;

// The assertions are checked by `vp check`.
describe("types of the local signers", () => {
  it("a key is a secret, and its layer can fail to be built", () => {
    expectTypeOf(Signer.privateKey(key)).toEqualTypeOf<
      Layer.Layer<Local | Signer.Digests, Signer.Error>
    >();
    expectTypeOf(Signer.privateKey).toBeCallableWith(key, { nonces: Signer.Nonces.serial });
    // @ts-expect-error a private key is never a plain string
    void Signer.privateKey("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
    // @ts-expect-error nor its bytes
    void Signer.privateKey(new Uint8Array(32));
    // @ts-expect-error nor a secret that is no text
    void Signer.privateKey(Redacted.make(new Uint8Array(32)));
  });

  it("an account and a function that signs digests are signers that cannot fail to be built", () => {
    expectTypeOf(Signer.make(account)).toEqualTypeOf<Layer.Layer<Signer.Signer | Signer.Sender>>();
    const kms = Signer.fromSign({
      address: Address.zero,
      sign: (digest) => Effect.succeed(digest),
    });
    expectTypeOf(kms).toEqualTypeOf<Layer.Layer<Local | Signer.Digests>>();
    expectTypeOf(Signer.fromSign)
      .parameter(0)
      .toHaveProperty("sign")
      .toEqualTypeOf<(digest: Hex.Hex) => Effect.Effect<Hex.Hex, Signer.Error>>();
    // @ts-expect-error what signs a digest fails as a signer does
    void Signer.fromSign({ address: Address.zero, sign: () => Effect.fail("no") });
  });

  it("an account that signs authorizations is an Authorizer, and one that does not is none", () => {
    expectTypeOf(Signer.make(authorizing)).toEqualTypeOf<Layer.Layer<Local>>();
    expectTypeOf(Signer.make).toBeCallableWith(authorizing, { nonces: Signer.Nonces.serial });
    const authorization = Signer.signAuthorization(Address.zero, { nonce: 0, everyChain: true });
    expectTypeOf(authorization).toEqualTypeOf<
      Effect.Effect<
        Authorization.Authorization,
        Signer.Rejected | Signer.Error | Tx.NoContract | Transport.Error,
        Signer.Authorizer | Transport.Transport
      >
    >();
    const signed = authorization.pipe(Effect.provide(Signer.make(account)));
    expectTypeOf<Effect.Services<typeof signed>>().toEqualTypeOf<
      Signer.Authorizer | Transport.Transport
    >();
  });

  it("a transaction to sign is flat, with its nonce and its gas decided", () => {
    expectTypeOf<Signer.Unsigned["nonce"]>().toEqualTypeOf<number>();
    expectTypeOf<Signer.Unsigned["gas"]>().toEqualTypeOf<bigint>();
    expectTypeOf<Signer.Unsigned["chainId"]>().toEqualTypeOf<number>();
    expectTypeOf<Signer.Unsigned["maxFeePerGas"]>().toEqualTypeOf<bigint | undefined>();
    expectTypeOf<Signer.Unsigned>().not.toHaveProperty("fields");
    // it is what the serialiser takes, as it is
    expectTypeOf<Signer.Unsigned>().toExtend<Transaction.Unsigned>();
    expectTypeOf<Signer.Account["signTransaction"]>().toEqualTypeOf<
      (transaction: Signer.Unsigned) => Effect.Effect<Hex.Hex, Signer.Rejected | Signer.Error>
    >();
  });

  it("several signers as one fail and need as any of them does", () => {
    expectTypeOf(Signer.all([Signer.make(account)])).toEqualTypeOf<
      Layer.Layer<Signer.Signer | Signer.Sender>
    >();
    // one of them authorizes, and signs digests: so do they together
    expectTypeOf(Signer.all([Signer.privateKey(key), Signer.make(account)])).toEqualTypeOf<
      Layer.Layer<Local | Signer.Digests, Signer.Error>
    >();
    expectTypeOf(Signer.all([Signer.make(authorizing), Signer.make(account)])).toEqualTypeOf<
      Layer.Layer<Local>
    >();
    expectTypeOf(Signer.all([Signer.privateKey(key), remote])).toEqualTypeOf<
      Layer.Layer<Local | Signer.Digests, Signer.Error | "down", Transport.Transport>
    >();
    expectTypeOf(Signer.all([remote, Signer.make(account)])).toEqualTypeOf<
      Layer.Layer<Signer.Signer | Signer.Sender, "down", Transport.Transport>
    >();
    // each of them sends: a signer that only signs is not one of them
    // @ts-expect-error `SignOnly.privateKey` provides no `Signer.Sender`
    void Signer.all([Signer.privateKey(key), SignOnly.privateKey(key)]);
  });

  it("a strategy for nonces is one function, which adds a node's failures to those of the send", () => {
    const used = Signer.Nonces.serial.use(Address.zero, 1, 1, (nonce) =>
      nonce > 0 ? Effect.succeed("sent" as const) : Effect.fail("refused" as const),
    );
    expectTypeOf(used).toEqualTypeOf<
      Effect.Effect<"sent", "refused" | Transport.Error, Transport.Transport>
    >();
    expectTypeOf(
      Signer.Nonces.pipelined({ inFlight: 16, gap: "fill" }),
    ).toEqualTypeOf<Signer.BuiltInNonces>();
    expectTypeOf(Signer.Nonces.serial).toExtend<Signer.Nonces>();
    expectTypeOf(Signer.Nonces.pipelined).toBeCallableWith({ inFlight: 16, gap: "leave" });
    // @ts-expect-error how many at once has to be said
    void Signer.Nonces.pipelined({ gap: "fill" });
    // @ts-expect-error and what becomes of a hole: to fill it is paid for
    void Signer.Nonces.pipelined({ inFlight: 16 });
    // @ts-expect-error a hole is filled or left
    void Signer.Nonces.pipelined({ inFlight: 16, gap: "skip" });
    const own: Signer.Nonces = { use: (_account, _chainId, _count, send) => send(0) };
    expectTypeOf(own.use).parameter(2).toEqualTypeOf<number>();
    // it fails with anything, such as what a database says
    const failing: Signer.Nonces = {
      use: (_account, _chainId, _count, send) =>
        Effect.andThen(send(0), Effect.fail("the row is gone")),
    };
    expectTypeOf(failing.use(Address.zero, 1, 1, () => Effect.succeed("sent"))).toEqualTypeOf<
      Effect.Effect<string, unknown, Transport.Transport>
    >();
    // @ts-expect-error a strategy cannot pass over how many nonces a transaction takes
    const blind: Signer.Nonces = { use: (_account, _chainId, send) => send(0) };
    // @ts-expect-error nor can who takes one
    void blind.use(Address.zero, 1, () => Effect.void);
    expectTypeOf<Signer.LocalOptions>().toEqualTypeOf<{ readonly nonces?: Signer.Nonces }>();
    expectTypeOf(Signer.make).toBeCallableWith(account, { nonces: own });
  });

  it("signing needs a signer, and a transaction a node too", () => {
    expectTypeOf(Signer.signMessage("hello")).toEqualTypeOf<
      Effect.Effect<Hex.Hex, Signer.Rejected | Signer.Error, Signer.Signer>
    >();
    expectTypeOf(Signer.signMessage).toBeCallableWith({ raw: "0x01" }, { from: Address.zero });
    // @ts-expect-error raw bytes are hex
    void Signer.signMessage({ raw: "hello" });
    expectTypeOf(Signer.signTypedData).returns.toEqualTypeOf<
      Effect.Effect<Hex.Hex, Signer.Rejected | Signer.Error, Signer.Signer>
    >();
    expectTypeOf(Signer.signTransaction(call, { fields: { nonce: 1 } })).toEqualTypeOf<
      Effect.Effect<
        Signer.Signed,
        | Signer.Rejected
        | Tx.Unsupported
        | Tx.NoContract
        | Tx.Reverted<never>
        | Abi.Error
        | Signer.Error
        | Transport.Error,
        Signer.Sender | Transport.Transport
      >
    >();
    expectTypeOf<Signer.Signed>().toEqualTypeOf<{
      readonly raw: Hex.Hex;
      readonly hash: Hash.Hash;
      readonly nonce: number;
      readonly from: Address.Address;
      readonly chainId: number;
    }>();
  });

  it("what a signer can do is asked for a chain: the one given, or the transport's", () => {
    type Answer<R> = Effect.Effect<Signer.Capabilities, Signer.Error, R>;
    // the chain is said: a signer answers, and nothing else is needed
    expectTypeOf(Signer.capabilities({ chainId: 1 })).toEqualTypeOf<Answer<Signer.Sender>>();
    expectTypeOf(Signer.capabilities({ chainId: 1, from: Address.zero })).toEqualTypeOf<
      Answer<Signer.Sender>
    >();
    // the chain is left out: it is the transport's, which is then needed
    expectTypeOf(Signer.capabilities()).toEqualTypeOf<
      Answer<Signer.Sender | Transport.Transport>
    >();
    expectTypeOf(Signer.capabilities({ from: Address.zero })).toEqualTypeOf<
      Answer<Signer.Sender | Transport.Transport>
    >();
    // with a signer provided, the first is ready to run, and the second still needs its transport
    const signer = Signer.make(account);
    const ready: Answer<never> = Signer.capabilities({ chainId: 1 }).pipe(Effect.provide(signer));
    // @ts-expect-error with no chain and no transport, it does not compile
    const stuck: Answer<never> = Signer.capabilities().pipe(Effect.provide(signer));
    void [ready, stuck];
  });

  it("a counter that starts over needs the transport, whose chain it is on", () => {
    expectTypeOf(Signer.Nonces.reset(Address.zero)).toEqualTypeOf<
      Effect.Effect<void, Transport.Error, Transport.Transport>
    >();
    // the nonce that is missing is on the reason of the failure
    type Missing = Extract<Signer.Error["reason"], { readonly _tag: "MissingNonce" }>;
    expectTypeOf<Missing["nonce"]>().toEqualTypeOf<number>();
  });

  it("how signed bytes go out is a reference: one function, replaced for what is inside", () => {
    expectTypeOf(Tx.Broadcast).toEqualTypeOf<Context.Reference<Tx.Broadcast>>();
    expectTypeOf<Tx.Broadcast["send"]>().toEqualTypeOf<
      (
        raw: Hex.Hex,
      ) => Effect.Effect<
        Hash.Hash | Tx.Receipt,
        Transport.Error | CodecError.CodecError,
        Transport.Transport
      >
    >();
    // it fails as a method of the JSON-RPC layer does: such a method is one, as it is
    const plain: Tx.Broadcast = { send: Eth.sendRawTransaction };
    void plain;
    const relayed = Signer.signMessage("hello").pipe(
      Effect.provideService(Tx.Broadcast, { send: () => Effect.succeed("0x00") }),
    );
    expectTypeOf(relayed).toEqualTypeOf(Signer.signMessage("hello"));
  });
});
