---
"@ethect/core": minor
---

A program that only signs no longer ships what sends. The signer is two services: `Signer.Signer` signs messages and typed data, and `Signer.Sender` sends. A new module, `Signing`, builds the first alone.

```ts
import { Effect } from "effect";
import { type Eip1193, Signer, Signing } from "@ethect/core";

declare const provider: Eip1193.Provider;

const login = Signer.signMessage("Sign in to Example").pipe(Effect.provide(Signing.wallet(provider)));
```

- `Signer.Signer` holds `accounts`, `signMessage` and `signTypedData`. `Signer.accounts`, `Signer.address`, `Signer.signMessage` and `Signer.signTypedData` need it.
- `Signer.Sender` holds `accounts`, `capabilities`, `submit`, `status` and `signTransaction`. `Tx.plan`, `Tx.submit`, `Tx.wait` and `Tx.send` need it with a `Transport`, and so do `Signer.signTransaction` and `Signer.capabilities`. `Tx.simulate` and `Tx.receipt` need no signer. A send takes its sender from `Sender.accounts`: a signer of your own may send from another account than the one that signs messages.
- `Signer.privateKey`, `fromSign`, `make`, `wallet`, `connected` and `all` keep their names and options, and provide both services. `TestSigner.layer` does too.
- `Signing.privateKey(key)`, `Signing.fromSign(signer)`, `Signing.make(account)`, `Signing.wallet(provider, { onWrongChain })` and `Signing.connected({ onWrongChain })` provide `Signer.Signer` alone. `Signing.Account` is what `Signing.make` takes: an `address`, `signMessage` and `signTypedData`. The module is also at `@ethect/core/Signing`.
- A program with a layer of `Signing` that sends does not compile: it still needs `Signer.Sender`. Nothing fails at run time because a service is missing.
- One `Signer.signMessage` with a local key, bundled with rolldown: 144.9 kB minified with `Signing.privateKey`, 50.2 kB gzipped, instead of 197.6 kB and 68.5 kB. A program that sends grows by 230 to 260 bytes.

What breaks:

- A type that names what a send needs. `Effect<A, E, Signer.Signer | Transport.Transport>` for `Tx.send`, `Tx.plan`, `Tx.submit`, `Tx.wait`, `Signer.signTransaction` or `Signer.capabilities` is now `Effect<A, E, Signer.Sender | Transport.Transport>`. `yield* Signer.Signer` to call `submit`, `status`, `capabilities` or `signTransaction` is now `yield* Signer.Sender`.
- A signer of your own made with `Layer.succeed(Signer.Signer)` and every member. It now provides two services: `accounts`, `signMessage` and `signTypedData` to `Signer.Signer`, and `accounts`, `capabilities`, `submit`, `status` and `signTransaction` to `Signer.Sender`, for example with `Layer.merge`. A signer that only signs provides the first alone.
