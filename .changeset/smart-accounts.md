---
"@ethect/core": minor
---

Gasless transactions and passkeys. A smart account (ERC-4337) can be the signer of a program:
`Tx.send` makes one operation of its calls, and you can pay for its gas. The program does not change.

```ts
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { base } from "@ethect/core/chains";
import { Bundler, Passkey, Paymaster, SmartAccount } from "@ethect/core/erc4337";

// your own server, which adds the key of a service that sends and pays
const service = base.pipe(Transport.http("https://example.com/api/gas"));

export const accountOf = (passkey: Passkey.Credential) =>
  SmartAccount.sponsored(SmartAccount.coinbasePasskey(passkey)).pipe(
    Layer.provide([
      Passkey.browser, // who signs
      Paymaster.layer(service), // who pays
      Bundler.layer(service), // who sends
    ]),
    Layer.provideMerge(Transport.layer(base)),
    Layer.provide(FetchHttpClient.layer),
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
- A failure of `Tx.submit` from a smart account says that nothing was sent. When nobody can say
  whether the bundler has the operation, you get its handle, and `Tx.wait` says what became of it.
  An operation is signed again, or said to be dropped, only when the chain proves that it cannot run.
- The first operation of an account goes alone. The sends beside it wait for it, then go at once.
- A server that answers a send with HTTP 401 or 403 did nothing: the send fails at once, for a key too.
  Before, the same bytes were sent again for two minutes.

**Nothing breaks in a program that sends.** `Signer.privateKey`, `Signer.fromSign` and their twins in
`Signing` also give `Signer.Digests`. A layer you annotated without it still compiles: name it where a
smart account needs it.

`Tx.Handle.Status` may have `logs`: which logs of the transaction are those of the calls. The receipts of
`Tx.wait` then hold these alone. A signer that does not give it changes nothing.
