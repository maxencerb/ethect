/** The signers that sign here, as a script or a bot writes them against the built package. */
import {
  Address,
  type Call,
  Delegation,
  type Hex,
  Signer,
  SignOnly,
  Transport,
  Tx,
  type TypedData,
} from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";
import { Config, Effect, Layer, type Redacted } from "effect";
import { FetchHttpClient } from "effect/http";
import { expectType, type Same } from "./assert.js";

declare const treasury: Address.Address;
declare const kmsSign: (digest: Hex.Hex) => Effect.Effect<Hex.Hex, Signer.Error>;
declare const call: Call.Call<unknown, never>;
declare const permit: Signer.TypedData;
// the data to sign has its name in both modules
expectType<Same<TypedData.TypedData, Signer.TypedData>>();

// --- a key from the environment --------------------------------------------------------------
// a key is read as a secret and given as it is: the layer fails on a value that is no key
const Script = Signer.privateKeyConfig(Config.Redacted("PRIVATE_KEY"));
expectType<Same<Layer.Error<typeof Script>, Signer.Error>>();
// it signs messages, it sends, it signs authorizations, and any 32 bytes
type Local = Signer.Signer | Signer.Sender | Signer.Authorizer | Signer.Digests;
expectType<Same<Layer.Success<typeof Script>, Local>>();

declare const key: Redacted.Redacted<string>;
expectType<Same<ReturnType<typeof Signer.privateKey>, Layer.Layer<Local, Signer.Error>>>();
// @ts-expect-error a private key is never a plain string
Signer.privateKey("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
// @ts-expect-error nor an object that holds one
Signer.privateKey({ key });

// --- a KMS, an account of its own, several as one ---------------------------------------------
const Kms = Signer.fromSign({ address: treasury, sign: kmsSign });
expectType<Same<typeof Kms, Layer.Layer<Local>>>();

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

// an account that signs authorizations too says so, and is an `Authorizer`. It signs no digest
const upgraded = Signer.make({ ...device, signAuthorization: () => Effect.succeed("0x") });
expectType<Same<typeof upgraded, Layer.Layer<Exclude<Local, Signer.Digests>>>>();

const Team = Signer.all([Signer.privateKey(key), Kms, Signer.make(device)]);
expectType<Same<typeof Team, Layer.Layer<Local, Signer.Error>>>();
// of accounts that sign none, together, there is none
const Devices = Signer.all([Signer.make(device), Signer.make(device)]);
expectType<Same<typeof Devices, Layer.Layer<Signer.Signer | Signer.Sender>>>();

// --- authorizations ---------------------------------------------------------------------------
// the count of an account is a number, and what is signed is what a node answers
const authorized = Signer.signAuthorization(treasury, { nonce: 0 });
expectType<Same<Effect.Success<typeof authorized>["chainId"], bigint>>();
expectType<Same<Effect.Success<typeof authorized>["nonce"], bigint>>();
expectType<Same<Effect.Services<typeof authorized>, Signer.Authorizer | Transport.Transport>>();
const batched = Kms.pipe(Delegation.batching(Delegation.simple7702));
expectType<Same<typeof batched, Layer.Layer<Local>>>();
// @ts-expect-error a device that signs no authorization does not delegate
Signer.make(device).pipe(Delegation.batching(Delegation.simple7702));

// --- nonces -----------------------------------------------------------------------------------
const Fast = Signer.privateKey(key, {
  nonces: Signer.Nonces.pipelined({ inFlight: 16, gap: "fill" }),
});
expectType<Same<typeof Fast, Layer.Layer<Local, Signer.Error>>>();
Signer.Nonces.pipelined({ inFlight: 16, gap: "leave" });
// @ts-expect-error to fill a hole is paid for: it is said, or left out by saying so
Signer.Nonces.pipelined({ inFlight: 16 });
// @ts-expect-error a hole is filled or left
Signer.Nonces.pipelined({ inFlight: 16, gap: "retry" });

// a strategy of one's own is one function: a row lock in a database, a counter in a store
declare const locked: <A, E, R>(
  key: string,
  use: (next: number) => Effect.Effect<A, E, R>,
  /** How many the transaction takes: two when its account delegates in it. */
  count: number,
) => Effect.Effect<A, E, R>;
const shared: Signer.Nonces = {
  use: (account, chainId, send, count = 1) => locked(`${chainId}:${account}`, send, count),
};
Signer.fromSign({ address: treasury, sign: kmsSign }, { nonces: shared });

// --- signing without sending ------------------------------------------------------------------
const signing = Effect.gen(function* () {
  const text = yield* Signer.signMessage("hello");
  const bytes = yield* Signer.signMessage({ raw: "0xdeadbeef" }, { from: treasury });
  const typed = yield* Signer.signTypedData(permit, { timeout: "2 minutes" });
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
// @ts-expect-error a number in a text is no duration
Signer.signMessage("hello", { timeout: "120" });

// --- signing alone: a signer of `SignOnly` ---------------------------------------------------
// a login signed in a backend: nothing that sends is in the program
const login = Signer.signMessage("Sign in").pipe(Effect.provide(SignOnly.privateKey(key)));
expectType<Same<typeof login, Effect.Effect<Hex.Hex, Signer.Rejected | Signer.Error, never>>>();
type Alone = Signer.Signer | Signer.Authorizer | Signer.Digests;
expectType<Same<ReturnType<typeof SignOnly.privateKey>, Layer.Layer<Alone, Signer.Error>>>();
expectType<Same<ReturnType<typeof SignOnly.privateKeyConfig>, Layer.Layer<Alone, Signer.Error>>>();
const signsAlone: SignOnly.Account = {
  address: treasury,
  signMessage: kmsSign,
  signTypedData: () => Effect.fail(new Signer.Rejected({ message: "The device said no" })),
};
expectType<Same<ReturnType<typeof SignOnly.make>, Layer.Layer<Signer.Signer>>>();
void SignOnly.make(signsAlone);
expectType<Same<ReturnType<typeof SignOnly.fromSign>, Layer.Layer<Alone>>>();
// a signer that only signs does not send: the program says what is missing
const unsent = Tx.send(call).pipe(
  Effect.provide(SignOnly.fromSign({ address: treasury, sign: kmsSign })),
);
expectType<Same<Effect.Services<typeof unsent>, Signer.Sender | Transport.Transport>>();
// @ts-expect-error nonces are for a signer that sends
SignOnly.privateKey(key, { nonces: Signer.Nonces.serial });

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
    // a node on another chain is a mistake of the program
    Layer.orDie,
    Layer.provide(FetchHttpClient.layer),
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
