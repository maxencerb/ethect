/** Frame transactions, as an application writes them: from the entry point of their own. */
import {
  type AbiError,
  Address,
  Erc20,
  type Hash,
  type Hex,
  Signer,
  type Transport,
  Tx,
} from "@ethect/core";
import { Frame, FrameSigner, FrameTx, Prover } from "@ethect/core/experimental";
import { Effect, type Layer, Option, type Redacted, type Result } from "effect";
import { expectType, type Same } from "./assert.js";

declare const key: Redacted.Redacted<string>;
declare const user: Address.Address;
declare const hash: Hash.Hash;

const USDC = Address.makeUnsafe("0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48");
const pay = Erc20(USDC).transfer(user, 5n);

// --- the signer goes where the one of `Signer` goes: the program does not change ---
const Today = Signer.privateKey(key);
const Framed = FrameSigner.privateKey(key, { expiresIn: "5 minutes" });
expectType<Same<typeof Framed, Layer.Layer<Signer.Signer | Signer.Sender, Signer.Error>>>();
export const today = Tx.send([pay]).pipe(Effect.provide(Today));
export const framed = Tx.send([pay]).pipe(Effect.provide(Framed));
expectType<Same<Effect.Services<typeof framed>, Effect.Services<typeof today>>>();
expectType<Same<Effect.Error<typeof framed>, Effect.Error<typeof today>>>();

// an account of any kind sends, and does not say how it signs a message
expectType<Same<ReturnType<typeof FrameSigner.make>, Layer.Layer<Signer.Sender>>>();
export const signs = Signer.signMessage("hello").pipe(
  Effect.provide(FrameSigner.make({ address: user, proofs: [] })),
);
expectType<Same<Effect.Services<typeof signs>, Signer.Signer>>();

// --- the frames are values, once their calls are encoded ---
const called = Frame.call(pay);
expectType<Same<typeof called, Effect.Effect<Frame.Draft, AbiError.AbiError>>>();
expectType<Same<ReturnType<typeof Frame.verify>, Frame.Draft>>();

// @ts-expect-error a frame calls a contract: it creates none
Frame.call({ data: "0x6000" });
// @ts-expect-error a limit is two numbers
Frame.call(pay, { gas: 50_000n });
// @ts-expect-error a payer says yes to paying, to sending or to both
Frame.verify({ approves: "nothing" });

// --- prepared, signed, sent: a type for each, and a transport for the first and the last ---
export const byHand = Effect.gen(function* () {
  const me = yield* Prover.privateKey(key);
  const transaction = yield* FrameTx.prepare({
    sender: me.address,
    proofs: [me],
    frames: [Frame.verify(), yield* Frame.call(pay)],
  });
  expectType<Same<typeof transaction, FrameTx.Unsigned>>();
  // @ts-expect-error it is not signed
  FrameTx.serialize(transaction);
  const signed = yield* FrameTx.sign(transaction);
  expectType<Same<typeof signed, FrameTx.Signed>>();
  return yield* FrameTx.submit(signed);
});
expectType<Same<Effect.Success<typeof byHand>, Hash.Hash>>();
expectType<Same<Effect.Services<typeof byHand>, Transport.Transport>>();
expectType<
  Same<
    Effect.Error<typeof byHand>,
    | AbiError.AbiError
    | FrameTx.Invalid
    | Signer.Error
    | Signer.Rejected
    | Transport.Error
    | Tx.Reverted<never>
    | Tx.Unsupported
  >
>();

// @ts-expect-error a frame has its limits before it is signed
FrameTx.sign({ chainId: 1, nonce: 0n, sender: user, proofs: [], frames: [Frame.verify()] });

// --- a key of another curve is a value ---
declare const prove: (hash: Hex.Hex) => Effect.Effect<Hex.Hex, Signer.Error>;
declare const publicKey: Hex.Hex;
export const other: Prover.Prover = {
  verifier: user,
  key: publicKey,
  length: 6772,
  gas: 23_600n,
  hash: 40,
  prove,
};

// --- read back: none for one the node does not have ---
export const outcomes = Effect.gen(function* () {
  const receipt = yield* FrameTx.receipt(hash);
  return Option.match(receipt, {
    onNone: () => [],
    onSome: ({ frames }) => frames.map(({ outcome }) => (outcome === "failed" ? "no" : "yes")),
  });
});
expectType<Same<Effect.Success<typeof outcomes>, Array<"no" | "yes">>>();

// --- its bytes, as `Transaction` gives those of the other types: an effect, and a `Result` beside ---
declare const signed: FrameTx.Signed;
expectType<Same<ReturnType<typeof FrameTx.serialize>, Effect.Effect<Hex.Hex, FrameTx.Invalid>>>();
expectType<
  Same<ReturnType<typeof FrameTx.parse>, Effect.Effect<FrameTx.Signed, FrameTx.Invalid>>
>();
expectType<Same<ReturnType<typeof FrameTx.hash>, Effect.Effect<Hash.Hash, FrameTx.Invalid>>>();
export const checkedOf = FrameTx.check(signed);
expectType<Same<typeof checkedOf, Effect.Effect<FrameTx.Signed, FrameTx.Invalid>>>();
export const checkedNow = FrameTx.checkResult(signed);
expectType<Same<typeof checkedNow, Result.Result<FrameTx.Signed, FrameTx.Invalid>>>();
