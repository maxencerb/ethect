/** Seed phrases, as a script or a wallet writes them against the built package. */
import { Signer, SignOnly } from "@ethect/core";
import { Mnemonic } from "@ethect/core/mnemonic";
import { english } from "@ethect/core/mnemonic/english";
import { japanese } from "@ethect/core/mnemonic/japanese";
import { Config, Effect, Layer, type Redacted } from "effect";
import { expectType, type Same } from "./assert.js";

declare const typed: Redacted.Redacted<string>;
declare const passphrase: Redacted.Redacted<string>;

// --- the accounts of a phrase in the environment ----------------------------------------------
const Accounts = Layer.unwrap(
  Effect.gen(function* () {
    const phrase = yield* Mnemonic.make(yield* Config.Redacted("MNEMONIC"), english);
    return Mnemonic.signer(phrase, {
      paths: [Mnemonic.path(0), Mnemonic.path(1), "m/44'/60'/1'/0/0"],
      passphrase,
      nonces: Signer.Nonces.pipelined({ inFlight: 4, gap: "fill" }),
    });
  }),
);
expectType<Same<Layer.Error<typeof Accounts>, Mnemonic.Error | Config.ConfigError>>();
// what a local key provides, and nothing less
type OfAKey = Layer.Success<ReturnType<typeof Signer.privateKey>>;
expectType<Same<Layer.Success<typeof Accounts>, OfAKey>>();
expectType<Same<ReturnType<typeof Mnemonic.signer>, Layer.Layer<OfAKey, Mnemonic.Error>>>();

// --- a phrase is checked before anything is derived from it -------------------------------------
expectType<
  Same<ReturnType<typeof Mnemonic.make>, Effect.Effect<Mnemonic.Mnemonic, Mnemonic.Error>>
>();
// @ts-expect-error a phrase that was not checked opens nothing
Mnemonic.signer(typed);
// @ts-expect-error nor does it give a seed
Mnemonic.toSeed(typed);
// @ts-expect-error a phrase is never a plain string
Mnemonic.make("test test test test test test test test test test test junk", english);
// @ts-expect-error the word list is said
Mnemonic.make(typed);
// @ts-expect-error a passphrase is a secret too
Mnemonic.signer(null as never, { passphrase: "a 25th word" });

// --- a new one, its seed and its keys: only a path can be wrong ---------------------------------
const fresh = Mnemonic.generate(japanese, { words: 24 });
expectType<Same<typeof fresh, Effect.Effect<Mnemonic.Mnemonic>>>();
// @ts-expect-error a phrase has 12, 15, 18, 21 or 24 words
Mnemonic.generate(english, { words: 13 });
const signsOnly = Effect.gen(function* () {
  const seed = yield* Mnemonic.toSeed(yield* fresh, { passphrase });
  return SignOnly.privateKey(yield* Mnemonic.privateKey(seed, Mnemonic.path(0)));
});
expectType<
  Same<
    typeof signsOnly,
    Effect.Effect<
      Layer.Layer<Signer.Signer | Signer.Authorizer | Signer.Digests, Signer.Error>,
      Mnemonic.Error
    >
  >
>();

// --- a new key, with no phrase ------------------------------------------------------------------
expectType<Same<typeof Signer.generatePrivateKey, Effect.Effect<Redacted.Redacted<string>>>>();
export const burner = Effect.map(Signer.generatePrivateKey, (key) => Signer.privateKey(key));
