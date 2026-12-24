/** The signers that sign here, as a script or a bot writes them against the built package. */
import { Address, type Call, type Hex, Signer, Signing, Transport, Tx } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { Config, Effect, Layer, type Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { expectType, type Same } from "./assert.js";

declare const treasury: Address.Address;
declare const kmsSign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, Signer.Error>;
declare const call: Call.Call<unknown, never>;
declare const permit: Signer.TypedData;

// --- a key from the environment --------------------------------------------------------------
// a key is read as a secret and given as it is: the layer fails on a value that is no key
const Script = Layer.unwrap(Effect.map(Config.Redacted("PRIVATE_KEY"), Signer.privateKey));
expectType<Same<Layer.Error<typeof Script>, Signer.Error | Config.ConfigError>>();
expectType<Same<Layer.Success<typeof Script>, Signer.Signer | Signer.Sender>>();

declare const key: Redacted.Redacted<string>;
expectType<
  Same<
    ReturnType<typeof Signer.privateKey>,
    Layer.Layer<Signer.Signer | Signer.Sender, Signer.Error>
  >
>();
// @ts-expect-error a private key is never a plain string
Signer.privateKey("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
// @ts-expect-error nor an object that holds one
Signer.privateKey({ key });

// --- a KMS, an account of its own, several as one ---------------------------------------------
const Kms = Signer.fromSign({ address: treasury, sign: kmsSign });
expectType<Same<typeof Kms, Layer.Layer<Signer.Signer | Signer.Sender>>>();

const device: Signer.Account = {
  address: treasury,
  // flat: the call, the chain, the nonce and the gas, then the fees
  signTransaction: ({ to, data, value, chainId, nonce, gas, maxFeePerGas }) => {
    expectType<Same<typeof nonce, number>>();
    expectType<Same<typeof gas, bigint>>();
    expectType<Same<typeof chainId, number>>();
    expectType<Same<typeof maxFeePerGas, bigint | undefined>>();
    void [to, data, value];
    return Effect.fail(new Signer.Rejected({ message: "The device said no" }));
  },
  signMessage: kmsSign,
  signTypedData: () => Effect.fail(new Signer.Rejected({ message: "The device said no" })),
};
expectType<Same<ReturnType<typeof Signer.make>, Layer.Layer<Signer.Signer | Signer.Sender>>>();

const Team = Signer.all(Signer.privateKey(key), Kms, Signer.make(device));
expectType<Same<typeof Team, Layer.Layer<Signer.Signer | Signer.Sender, Signer.Error>>>();

// --- nonces -----------------------------------------------------------------------------------
const Fast = Signer.privateKey(key, { nonces: Signer.Nonces.pipelined({ inFlight: 16 }) });
expectType<Same<typeof Fast, Layer.Layer<Signer.Signer | Signer.Sender, Signer.Error>>>();
Signer.Nonces.pipelined({ inFlight: 16, gap: "leave" });
// @ts-expect-error a hole is filled or left
Signer.Nonces.pipelined({ inFlight: 16, gap: "retry" });

// a strategy of one's own is one function: a row lock in a database, a counter in a store
declare const locked: <A, E, R>(
  key: string,
  use: (next: number) => Effect.Effect<A, E, R>,
) => Effect.Effect<A, E, R>;
const shared: Signer.Nonces = {
  use: (account, chainId, send) => locked(`${chainId}:${account}`, send),
};
Signer.fromSign({ address: treasury, sign: kmsSign }, { nonces: shared });

// --- signing without sending ------------------------------------------------------------------
const signing = Effect.gen(function* () {
  const text = yield* Signer.signMessage("hello");
  const bytes = yield* Signer.signMessage({ raw: "0xdeadbeef" }, { from: treasury });
  const typed = yield* Signer.signTypedData(permit);
  const signed = yield* Signer.signTransaction(call, { fields: { gas: 80_000n } });
  // what was signed is sent by whoever likes
  const hash = yield* Eth.sendRawTransaction(signed.raw);
  const { atomic, unattended } = yield* Signer.capabilities({ chainId: 1 });
  return { text, bytes, typed, signed, hash, atomic, unattended };
});
expectType<Same<Effect.Success<typeof signing>["signed"], Signer.Signed>>();
expectType<Same<Effect.Success<typeof signing>["text"], Hex.Hex>>();
expectType<
  Same<Effect.Services<typeof signing>, Signer.Signer | Signer.Sender | Transport.Transport>
>();
// @ts-expect-error raw bytes are hex
Signer.signMessage({ raw: "hello" });

// --- signing alone: a signer of `Signing` ---------------------------------------------------
// a login signed in a backend: nothing that sends is in the program
const login = Signer.signMessage("Sign in").pipe(Effect.provide(Signing.privateKey(key)));
expectType<Same<typeof login, Effect.Effect<Hex.Hex, Signer.Rejected | Signer.Error, never>>>();
expectType<Same<ReturnType<typeof Signing.privateKey>, Layer.Layer<Signer.Signer, Signer.Error>>>();
const signsAlone: Signing.Account = {
  address: treasury,
  signMessage: kmsSign,
  signTypedData: () => Effect.fail(new Signer.Rejected({ message: "The device said no" })),
};
expectType<Same<ReturnType<typeof Signing.make>, Layer.Layer<Signer.Signer>>>();
void Signing.make(signsAlone);
expectType<Same<ReturnType<typeof Signing.fromSign>, Layer.Layer<Signer.Signer>>>();
// a signer that only signs does not send: the program says what is missing
const unsent = Tx.send(call).pipe(
  Effect.provide(Signing.fromSign({ address: treasury, sign: kmsSign })),
);
expectType<Same<Effect.Services<typeof unsent>, Signer.Sender | Transport.Transport>>();
// @ts-expect-error nonces are for a signer that sends
Signing.privateKey(key, { nonces: Signer.Nonces.serial });

// --- what a signer can do, for a chain --------------------------------------------------------
type Answer<R> = Effect.Effect<Signer.Capabilities, Signer.Error, R>;
// the chain is said: a signer answers, and no transport is needed
const onBase = Signer.capabilities({ chainId: 8453, from: treasury });
expectType<Same<typeof onBase, Answer<Signer.Sender>>>();
void Effect.runPromise(Effect.provide(onBase, Kms));
// the chain is left out: it is the one of the transport, which is then needed
const here = Signer.capabilities();
expectType<Same<typeof here, Answer<Signer.Sender | Transport.Transport>>>();
expectType<Same<ReturnType<typeof Signer.capabilities>, typeof here>>();
// @ts-expect-error with no chain and no transport, it does not compile
void Effect.runPromise(Effect.provide(here, Kms));
// under several chains, the part of the program says which
const onMainnet = here.pipe(Transport.on(1));
expectType<Same<Effect.Services<typeof onMainnet>, Signer.Sender | Transport.Chains>>();

// --- how signed bytes go out ------------------------------------------------------------------
declare const relay: Tx.Broadcast["send"];
const viaRelay = signing.pipe(Effect.provideService(Tx.Broadcast, { send: relay }));
expectType<Same<typeof viaRelay, typeof signing>>();
// two nodes at once: the first that takes it gives the hash
const toBoth = (other: Layer.Layer<Transport.Transport>): Tx.Broadcast => ({
  send: (raw) =>
    Effect.raceAll([
      Eth.sendRawTransaction(raw),
      Eth.sendRawTransaction(raw).pipe(Effect.provide(other)),
    ]).pipe(Effect.catchTag("CodecError", Effect.die)),
});
void toBoth(
  Transport.layer(mainnet.pipe(Transport.http("https://rpc.example"))).pipe(
    Layer.provide(FetchHttpClient.layer),
    // a node on another chain is a mistake of the program
    Layer.orDie,
  ),
);
// @ts-expect-error a broadcast gives the hash of what it sent
Effect.provideService(Tx.Broadcast, { send: () => Effect.succeed(1) });

// --- how much more gas than measured ----------------------------------------------------------
const generous = signing.pipe(Effect.provideService(Tx.GasMargin, 0.5));
expectType<Same<typeof generous, typeof signing>>();
expectType<Same<Tx.Reverted["outOfGas"], true | undefined>>();
// @ts-expect-error a share of the estimate, and no amount of gas
Effect.provideService(Tx.GasMargin, 20_000n);
