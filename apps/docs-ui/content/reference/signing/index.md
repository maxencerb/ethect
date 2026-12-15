---
title: Signers that only sign (Signing)
description: The signers of Signer, for a program that signs and sends nothing. Each is a Layer that provides Signer.Signer alone, and ships no nonce, gas, fee or submission.
---

The [signers](/reference/signer) of `Signer`, for a program that signs and sends nothing: a
login, a permit, an order signed off-chain. Each is a `Layer` that provides `Signer.Signer`
alone. The program ships no nonce, gas, fee or submission.

```ts
import { Signing } from "@ethect/core";
```

| Export | Kind | Description |
| --- | --- | --- |
| [`Signing.privateKey(key)`](/reference/signing/private-key) | layer | A local key. Always a `Redacted`: a plain string does not compile. |
| [`Signing.fromSign(signer)`](/reference/signing/from-sign) | layer | Anything that signs a digest: a KMS, an HSM. |
| [`Signing.make(account)`](/reference/signing/make) | layer | An account that signs messages and typed data itself. |
| [`Signing.wallet(provider, options?)`](/reference/signing/wallet) | layer | An EIP-1193 wallet. |
| [`Signing.connected(options?)`](/reference/signing/connected) | layer | The wallet the app is connected to, whichever it is at the time. |
| [`Signing.Account`](/reference/signing/make#account) | type | What `Signing.make` takes: an `address`, `signMessage` and `signTypedData`. |

## Usage

```ts title="login.ts" {6,9-10}
import { Effect } from "effect";
import { type Eip1193, Signer, Signing } from "@ethect/core";

declare const provider: Eip1193.Provider;

const Login = Signing.wallet(provider);

const login = Effect.gen(function* () {
  const me = yield* Signer.address;
  const signature = yield* Signer.signMessage(`Sign in to Example as ${me}`);
  return { me, signature };
}).pipe(Effect.provide(Login));
```

The functions that sign are those of `Signer`:
[`Signer.accounts`](/reference/signer/accounts),
[`Signer.address`](/reference/signer/accounts#address),
[`Signer.signMessage`](/reference/signer/sign-message) and
[`Signer.signTypedData`](/reference/signer/sign-typed-data). Only the layer changes.

### A send does not compile

What sends needs [`Signer.Sender`](/reference/signer#the-services), which no layer of
`Signing` provides. The program says so in its type: nothing fails at run time for it.

```ts {4,8}
import { Config, Effect, Layer } from "effect";
import { type Address, Signing, Tx } from "@ethect/core";

const Key = Layer.unwrap(Effect.map(Config.Redacted("PRIVATE_KEY"), Signing.privateKey));

const pay = (to: Address.Address) =>
  Tx.send({ to, value: 1n }).pipe(Effect.provide(Key));
// Effect<Receipt, …, Signer.Sender | Transport>: still needs what sends
```

To send, build the signer with `Signer`: each of its constructors provides both services.

### Next to Signer

| `Signing` | `Signer` | What is left out |
| --- | --- | --- |
| [`Signing.privateKey(key)`](/reference/signing/private-key) | [`Signer.privateKey(key, options?)`](/reference/signer/private-key) | the nonces, the gas, the fees, the submission |
| [`Signing.fromSign(signer)`](/reference/signing/from-sign) | [`Signer.fromSign(signer, options?)`](/reference/signer/from-sign) | the same |
| [`Signing.make(account)`](/reference/signing/make) | [`Signer.make(account, options?)`](/reference/signer/make) | the same, and `signTransaction` of the account |
| [`Signing.wallet(provider, options?)`](/reference/signing/wallet) | [`Signer.wallet(provider, options?)`](/reference/signer/wallet) | `capabilitiesRequestTimeout`, the capabilities and what listens for them |
| [`Signing.connected(options?)`](/reference/signing/connected) | [`Signer.connected(options?)`](/reference/signer/connected) | the same |

There is no `Signing.all`: [`Signer.all`](/reference/signer/all) gathers signers that send,
and a layer of `Signing` given to it does not compile.

### Bundle size

| One `Signer.signMessage` with a local key | Minified | Gzipped |
| --- | --- | --- |
| `Signing.privateKey(key)` | 92.0 kB | 33.3 kB |
| `Signer.privateKey(key)` | 190.5 kB | 66.2 kB |

Bundled as on the [installation page](/getting-started/installation#bundle-size), with
rolldown.

## Returns

`Layer<Signer.Signer, E, R>`

Every constructor gives a layer that provides the
[`Signer.Signer`](/reference/signer#the-services) service alone. `Signing.privateKey` fails
with `SignerError` `"InvalidKey"` when the value is no key, and `Signing.connected` needs the
[`Connection`](/reference/connection/layer) it follows. The others need nothing and cannot
fail.

## Under the hood

::Trace

A local key signs in your program. A wallet is asked. No node is asked anything.

::::Requests
:::Phase{when="a local key: `Signing.privateKey`"}
::Request{to="program" note="the accounts and every signature. No request"}
:::
:::Phase{when="`Signing.fromSign`, `Signing.make`"}
::Request{to="other" label="what holds the key" method="sign" note="one call per signature"}
:::
:::Phase{when="a wallet: `Signing.wallet`, `Signing.connected`"}
::Request{to="wallet" method="eth_accounts" note="the accounts. `Signing.connected` has them from the connection, with no request"}
::Request{to="wallet" method="eth_chainId" note="before typed data whose domain has a chain"}
::Request{to="wallet" method="personal_sign" note="a message. Typed data: `eth_signTypedData_v4`"}
:::
::::
