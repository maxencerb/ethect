---
"@ethect/core": minor
---

Smart accounts (ERC-4337), at `@ethect/core/erc4337`. A smart account is the signer of a program:
`Tx.send` makes one operation of its calls, and the program does not change.

```ts
import { Bundler, Paymaster, Passkey, SmartAccount } from "@ethect/core/erc4337";

const App = SmartAccount.sponsored(SmartAccount.coinbasePasskey(passkey)).pipe(
  Layer.provide([
    Passkey.browser, // who signs
    Paymaster.layer(base.pipe(Transport.http(url))), // who pays
    Bundler.layer(base.pipe(Transport.http(url))), // who sends
  ]),
  Layer.provideMerge(Transport.layer(base)),
);
```

- `SmartAccount.signer`: the account pays. `SmartAccount.sponsored`: a paymaster does, and a program
  that gives none does not compile.
- `SmartAccount.coinbase` and `coinbasePasskey`: Coinbase Smart Wallet, owned by a key, a KMS or a
  passkey. `SmartAccount.simple7702`: the account of a key, which keeps its address and is upgraded by
  its first operation (EIP-7702). Any other contract is a `SmartAccount` written by hand.
- `Bundler` and `Paymaster` (ERC-7677) are layers, given a URL as a node is. `Passkey` makes passkeys
  and has them sign.
- `UserOperation`: `prepare`, `sign` and `send`, one at a time, `refused` for why an operation was
  refused, and `hash`, `typedData`, `pack`, `unpack`, `logs`. `EntryPoint`: versions 0.6 to 0.9.
- `@ethect/core/testing` has `TestBundler`, which runs operations on anvil, and `TestPasskey`.
- `@ethect/core/rpc` has `BundlerRpc` and `PaymasterRpc`, with their types `UserOperation` and
  `PaymasterData`.
- `Signer.Digests` is a new service: what signs any 32 bytes.

What breaks:

- `Signer.privateKey`, `Signer.fromSign`, `Signing.privateKey` and `Signing.fromSign` give
  `Signer.Digests` too. A layer whose type is written by hand has to say it:

  ```ts
  // before
  const Key: Layer.Layer<Signer.Signer | Signer.Sender | Signer.Authorizer, Signer.Error> = …
  // after
  const Key: Layer.Layer<
    Signer.Signer | Signer.Sender | Signer.Authorizer | Signer.Digests,
    Signer.Error
  > = …
  ```

- `Tx.Unsupported` has a new `reason`, `"creation"`: a signer that deploys no contract was asked to. A
  `switch` over every reason needs a case for it.
- `Tx.Handle.Status` may have `logs`: which logs of the transaction are those of the calls. The
  receipts of `Tx.wait` then hold these alone. A signer that does not give it changes nothing.
