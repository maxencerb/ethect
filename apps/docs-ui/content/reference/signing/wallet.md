---
title: Signing.wallet
description: An EIP-1193 wallet that signs messages and typed data, and sends nothing. It asks for no capability and listens for none.
---

An EIP-1193 wallet that signs messages and typed data, and sends nothing. It asks for no
capability and listens for none.

## Usage

```ts title="login.ts" {7,10-11}
import { Effect } from "effect";
import { type Eip1193, Signer, Signing } from "@ethect/core";

// The wallet's provider: `window.ethereum`, or the one a wallet SDK returns.
declare const provider: Eip1193.Provider;

const Login = Signing.wallet(provider);

const login = Effect.gen(function* () {
  const me = yield* Signer.address; // eth_accounts
  const signature = yield* Signer.signMessage(`Sign in to Example as ${me}`); // personal_sign
  return { me, signature };
}).pipe(Effect.provide(Login));
```

The program needs no node. A page that signs in and sends later builds its signer with
[`Signer.wallet`](/reference/signer/wallet), which provides both services over the same
wallet.

### A wallet on another chain

A message is for no chain. Typed data whose domain has a `chainId` is for that chain, and the
wallet has to be on it.

```ts {6}
import { type Eip1193, Signing } from "@ethect/core";

declare const provider: Eip1193.Provider;

// Never asks the wallet to change chain.
const Strict = Signing.wallet(provider, { onWrongChain: "fail" });
```

| The wallet is | `"switch"`, the default | `"fail"` |
| --- | --- | --- |
| on the chain of the typed data | signs | signs |
| on another chain | is asked to switch, then signs | `SignerError` `"ChainMismatch"`: it is not asked to switch |

The rest is as for [`Signer.wallet`](/reference/signer/wallet#a-wallet-on-another-chain).

## Returns

`Layer<Signer.Signer>`

A layer that provides the [`Signer.Signer`](/reference/signer#the-services) service alone.
It needs nothing, and building it cannot fail: the wallet is asked nothing until something is
signed or read.

## Parameters

### provider

- **Type:** [`Eip1193.Provider`](/reference/eip1193#provider)

The wallet: any object with `request`, `on` and `removeListener`.

### options.onWrongChain (optional)

- **Type:** `"switch" | "fail"`
- **Default:** `"switch"`

What happens when typed data is for another chain than the one the wallet is on: see
[the table above](#a-wallet-on-another-chain).

## What the wallet is asked

| You ask | The wallet is asked | It gives |
| --- | --- | --- |
| `accounts` | `eth_accounts` | the accounts, the first being the active one |
| `signMessage(account, message)` | `personal_sign(message, account)` | the signature |
| `signTypedData(account, data)` | `eth_signTypedData_v4(account, json)`, on the chain of its domain | the signature |

## Behavior

- **It signs as `Signer.wallet` does.** The same requests, with the same addresses in their
  EIP-55 form, and typed data checked before the wallet is asked.
- **No capability.** It never asks `wallet_getCapabilities`, and does not listen to
  `accountsChanged`. It has no `capabilitiesRequestTimeout`.
- **One signature at a time.** The chain is checked and the signature asked as one step.
- **The wallet's chain is asked before typed data for a chain.** `eth_chainId`, each time:
  nothing it said before is kept. A message asks for no chain.
- **Its listener is removed.** The transport to the wallet listens to `message` while the
  layer lives, and stops when its scope closes.
- **Nothing is thrown.** What a provider throws or rejects with is a failure in the error
  channel.

## Errors

What the wallet answers, by its error code.

| Error | Reason | When |
| --- | --- | --- |
| `SignerRejected` | | `4001`: the user refused to sign, or to switch chain |
| `SignerError` | `"Unauthorized"` | `4100`: the account is not connected to the app |
| `SignerError` | `"Disconnected"` | `4900`, `4901`: the wallet has lost the chain |
| `SignerError` | `"ChainMismatch"` | the wallet is on another chain, and stays there |
| `SignerError` | `"UnknownChain"` | `4902`: the wallet does not know the chain to switch to |
| `SignerError` | `"Unknown"` | any other answer, with the wallet's error as `cause` |

## Under the hood

::Trace

Only the wallet is asked.

::::::Requests
:::Phase{when="building the layer"}
::Request{to="program" note="listens to `message`. No request"}
:::
:::Phase{when="`accounts`"}
::Request{to="wallet" method="eth_accounts" note="every time: the wallet does not prompt"}
:::
:::::Phase{when="`signTypedData` with a `chainId` in its domain: before the signature"}
::Request{to="wallet" method="eth_chainId" note="every time: nothing is kept"}
::::Case{when="the wallet is on another chain"}
:::Case{when="`&quot;switch&quot;`"}
::Request{to="wallet" method="wallet_switchEthereumChain({ chainId })"}
::Request{to="wallet" method="eth_chainId" note="again: the wallet has to be there"}
:::
::Case{when="`&quot;fail&quot;`" fails="`SignerError` `&quot;ChainMismatch&quot;`" note="no request"}
::::
:::::
:::Phase{when="`signMessage`"}
::Request{to="wallet" method="personal_sign"}
:::
:::Phase{when="`signTypedData`"}
::Request{to="wallet" method="eth_signTypedData_v4"}
:::
:::Phase{when="the layer's scope closes"}
::Request{to="program" note="the listener is removed"}
:::
::::::
