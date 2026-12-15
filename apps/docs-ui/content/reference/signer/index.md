---
title: Signers (Signer)
description: A signer holds accounts and makes them sign. A local key, a wallet, or the wallet an app is connected to, each a Layer that provides the Signer and Sender services.
---

A signer holds accounts and makes them sign: a local key, a wallet, or the wallet an app is
connected to. Each one is a `Layer` that provides two services: `Signer`, which signs messages
and typed data, and `Sender`, which [`Tx`](/reference/tx) sends through. A program that only
reads needs neither, and one that sends does not compile without a `Sender`.

A program that only signs can use [`Signing`](/reference/signing) instead: the same
constructors, giving `Signer` alone. It ships none of the code that sends.

```ts
import { Signer } from "@ethect/core";
```

| Export | Kind | Description |
| --- | --- | --- |
| [`Signer.privateKey(key, options?)`](/reference/signer/private-key) | layer | A local key. Always a `Redacted`: a plain string does not compile. |
| [`Signer.fromSign(account, options?)`](/reference/signer/from-sign) | layer | Anything that signs a digest: a KMS, an HSM. |
| [`Signer.make(account, options?)`](/reference/signer/make) | layer | An account that signs transactions, messages and typed data itself. |
| [`Signer.all(...signers)`](/reference/signer/all) | layer | Several signers as one: `from` picks the account. |
| [`Signer.wallet(provider, options?)`](/reference/signer/wallet) | layer | An EIP-1193 wallet. |
| [`Signer.connected(options?)`](/reference/signer/connected) | layer | The wallet the app is connected to, whichever it is at the time. |
| [`Signer.accounts`](/reference/signer/accounts) | effect | The accounts the signer holds. |
| [`Signer.address`](/reference/signer/accounts#address) | effect | The first of them: the sender when no `from` is given. |
| [`Signer.capabilities(options?)`](/reference/signer/accounts#capabilities) | function | What the signer can do for an account on a chain. |
| [`Signer.signMessage(message, options?)`](/reference/signer/sign-message) | function | Signs a message, and sends nothing. |
| [`Signer.signTypedData(data, options?)`](/reference/signer/sign-typed-data) | function | Signs EIP-712 typed data. |
| [`Signer.signTransaction(call, options?)`](/reference/signer/sign-transaction) | function | Signs a call as a transaction, and sends nothing. |
| [`Signer.Nonces`](/reference/signer/nonces) | strategies | How a local signer hands out nonces: `serial`, the default, or `pipelined`. |
| [`Signer.Signer`](#the-services) | service | What signs messages and typed data. |
| [`Signer.Sender`](#the-services) | service | What sends: [`Tx`](/reference/tx) asks for it. |
| [`Signer.Error`](#failures) | error | The signer cannot do what was asked. Its `_tag` is `"SignerError"`, and `reason` says why. |
| [`Signer.Rejected`](#failures) | error | The user refused what the wallet asked: to connect, to sign, to switch chain. Its `_tag` is `"SignerRejected"`. |
| `Signer.Estimate` | module | `Signer.Estimate.Reverted`: what a signer fails with when a call would revert, before anything is signed. |
| [`Signer.Capabilities`](/reference/signer/accounts#capabilities) | type | `atomic`, `unattended`, and `all` that a wallet reports. |
| [`Signer.TypedData`](/reference/signer/sign-typed-data#data) | type | EIP-712 typed data: `domain`, `types`, `primaryType`, `message`. |
| [`Signer.Signed`](/reference/signer/sign-transaction#signed) | type | A transaction that is signed and not sent: `raw`, `hash`, `nonce`, `from`, `chainId`. |
| [`Signer.Account`](/reference/signer/make#account) | type | What `Signer.make` takes: an `address` and the three functions that sign. |
| [`Signer.Unsigned`](/reference/signer/make#unsigned) | type | A transaction with every field decided, as an `Account` signs it. |
| [`Signer.LocalOptions`](/reference/signer/nonces#localoptions) | type | The options of a signer that signs here: `nonces`. |

## The services

Every constructor of `Signer` provides both services, built from the same key or wallet. Each
of [`Signing`](/reference/signing) provides `Signer.Signer` alone. A signer of your own is a
layer that provides `Signer.Signer`, `Signer.Sender`, or both. Calls arrive encoded: a signer
never sees an ABI. It uses the `Transport` of whoever calls it, and keeps none of its own.

| Service | Member | Does |
| --- | --- | --- |
| `Signer.Signer` | `accounts` | The accounts it holds. |
| | `signMessage(account, message)` | Signs the bytes of a message. |
| | `signTypedData(account, data)` | Signs typed data. |
| `Signer.Sender` | `accounts` | The accounts it sends from. |
| | `capabilities(account, chainId)` | What it can do for an account on a chain. |
| | `submit(request)` | Signs the calls as one and hands them to the network. Gives a `Tx.Pending`. |
| | `status(handle)` | Where a `Tx.Handle` it gave stands: a `Tx.Handle.Status`, with hashes and no receipts. |
| | `signTransaction(account, call, fields)` | Signs a transaction, and sends nothing. |

Which functions need which:

| Needs | Functions |
| --- | --- |
| `Signer.Signer` | [`Signer.accounts`](/reference/signer/accounts), [`Signer.address`](/reference/signer/accounts#address), [`Signer.signMessage`](/reference/signer/sign-message), [`Signer.signTypedData`](/reference/signer/sign-typed-data) |
| `Signer.Sender`, and a `Transport` | [`Tx.plan`](/reference/tx/plan), [`Tx.submit`](/reference/tx/submit), [`Tx.wait`](/reference/tx/wait), [`Tx.send`](/reference/tx/send), [`Signer.signTransaction`](/reference/signer/sign-transaction), [`Signer.capabilities`](/reference/signer/accounts#capabilities) |
| no signer | [`Tx.simulate`](/reference/tx/simulate), [`Tx.receipt`](/reference/tx/receipt), and every read |

The two `accounts` are the same for every constructor here. A signer of your own may give
different ones: an owner who signs messages, and a smart account that sends.

```ts {8,11}
import { Effect, Layer } from "effect";
import { Signer } from "@ethect/core";

declare const signs: Signer.Signer["Service"]; // signs messages as the owner
declare const sends: Signer.Sender["Service"]; // sends from the smart account

// Before: one `Layer.succeed(Signer.Signer)` with every member. Now: one layer per service.
const Smart = Layer.merge(Layer.succeed(Signer.Signer)(signs), Layer.succeed(Signer.Sender)(sends));

// `Signer.address` is the owner. A send is from the smart account.
const owner = Signer.address.pipe(Effect.provide(Smart));
```

## Failures

A user who refuses is `Signer.Rejected`, whose `_tag` is `"SignerRejected"`: it has a `message`
and nothing else. It is a plain class, and
[`Err.schema(Signer.Rejected)`](/reference/err/schema) is its Schema, written as
`{ "_tag": "SignerRejected", "message": "The user refused to sign" }`. `new` checks nothing: with fields of their types, it never throws. Its
tag was `"Rejected"` in 0.1.0-alpha.0.

Anything else the signer cannot do is `Signer.Error`, whose `_tag` is `"SignerError"`. It is
a plain class too, `Err.schema(Signer.Error)` is its Schema, and its `cause` is written as its own class, an
[`RpcError`](/reference/errors/rpc-error#as-a-schema) or a
[`CodecError`](/reference/errors/codec-error#as-a-schema):
`{ "_tag": "SignerError", "reason": "UnknownChain", "message": "…", "cause": { "_tag": "RpcError", "code": 4902, … } }`.

| `Signer.Error` `reason` | Means |
| --- | --- |
| `"Unauthorized"` | the signer does not hold the account, or holds none |
| `"ChainMismatch"` | the wallet is on another chain than the transaction is for |
| `"UnknownChain"` | the wallet does not know the chain |
| `"Disconnected"` | no wallet is connected, or it cannot be reached |
| `"InvalidKey"` | what was given as a key is not one |
| `"UnknownBatch"` | the wallet does not know the batch it is asked about: it is not the wallet that took it, or it has forgotten it. The batch may still be mined |
| `"Unknown"` | anything else. `cause` holds what the wallet answered: its refusal, an `RpcError`, or a `CodecError` for an answer that cannot be read, with the answer as its `value` |

## Under the hood

::Trace

A local key signs in your program and sends through your node. A wallet is asked for everything.

::::Requests
:::Phase{when="a local key: `Signer.privateKey`"}
::Request{to="program" note="the accounts and every signature. No request"}
::Request{to="node" method="eth_sendRawTransaction" note="to send, after the fees, the gas and the nonce"}
:::
:::Phase{when="a signing callback: `Signer.fromSign`"}
::Request{to="signer" note="your callback signs the digest, locally or through a service you choose"}
::Request{to="node" method="eth_sendRawTransaction" note="the default broadcast for a signed transaction"}
:::
:::Phase{when="a wallet: `Signer.wallet`, `Signer.connected`"}
::Request{to="wallet" method="eth_accounts" note="the accounts. `Signer.connected` has them from the connection, with no request"}
::Request{to="wallet" method="eth_chainId" note="before every signature that is for a chain"}
::Request{to="wallet" method="eth_sendTransaction" note="one call. Several calls: `wallet_sendCalls`"}
::Request{to="wallet" method="personal_sign" note="a message. Typed data: `eth_signTypedData_v4`"}
:::
::::

See [`Signer.privateKey`](/reference/signer/private-key#under-the-hood),
[`Signer.wallet`](/reference/signer/wallet#under-the-hood) and
[`Signer.connected`](/reference/signer/connected#under-the-hood).
