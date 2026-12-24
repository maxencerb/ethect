---
"@ethect/core": minor
---

Seed phrases, at `@ethect/core/mnemonic`: make one, check one, and send from its accounts. And `Signer.generatePrivateKey`, a new private key.

```ts
import { Config, Effect, Layer } from "effect";
import { Mnemonic } from "@ethect/core/mnemonic";
import { english } from "@ethect/core/mnemonic/english";

const Accounts = Layer.unwrap(
  Effect.gen(function* () {
    const phrase = yield* Mnemonic.make(yield* Config.Redacted("MNEMONIC"), english);
    return Mnemonic.signer(phrase, { paths: [Mnemonic.path(0), Mnemonic.path(1)] });
  }),
);
```

- `Mnemonic.signer(mnemonic, { paths, passphrase, nonces })` is a layer that provides what `Signer.privateKey` does, with one account per path. `from` picks the account, and the first is the default.
- `Mnemonic.make(phrase, wordlist)` checks a phrase someone gives. It fails with `Mnemonic.Error`, whose `reason` is `"WordCount"`, `"UnknownWord"` or `"Checksum"`, and whose message says which word is wrong by its place, never the word.
- `Mnemonic.generate(wordlist, { words })` makes a new one, of 12 words or as many as asked.
- `Mnemonic.toSeed`, `Mnemonic.path` and `Mnemonic.privateKey` give the key at a path, for a program that only signs, with `Signing.privateKey`, or that needs the key itself.
- The ten word lists of BIP-39 are each an import of its own: `@ethect/core/mnemonic/english`, `czech`, `french`, `italian`, `japanese`, `korean`, `portuguese`, `simplifiedChinese`, `spanish`, `traditionalChinese`.
- `Signer.generatePrivateKey` is an effect that gives a new key as a `Redacted`, as `Signer.privateKey` takes it.
- A phrase, a passphrase, a seed and a key are always `Redacted`: none is in a failure, a log or a span. A plain string does not compile.
- A program that imports none of it ships none of it. Beside `Signer.privateKey`, `Mnemonic.make` and `Mnemonic.signer` add 11.2 kB minified, 4.9 kB gzipped, and the English list 13.2 kB, 6.7 kB gzipped.

BIP-39 and BIP-32 are ported from `@scure/bip39` and `@scure/bip32` (MIT), and checked against them and against the vectors of the two BIPs. There is no new dependency.
