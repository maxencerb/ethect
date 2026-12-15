---
title: Signing.connected
description: A signer that follows the connection of an app, and only signs. It signs with the wallet that is connected, whichever it is at the time, and sends nothing.
---

A signer that follows the [connection](/reference/connection) of an app, and only signs. It
signs with the wallet that is connected, whichever it is at the time, and sends nothing.

## Usage

```ts {5-7,13-14}
import { Effect, Layer } from "effect";
import { Connection, Signer, Signing, Wallets } from "@ethect/core";

// The layers of an app that signs in, read from the bottom up.
const App = Signing.connected().pipe( // 3. signs with the connected wallet
  Layer.provideMerge(Connection.layer()), // 2. which wallet is connected
  Layer.provideMerge(Wallets.browser), // 1. which wallets are installed
);

// A click on a wallet, then a signature from the account the user picked.
const signIn = (wallet: Wallets.Wallet) =>
  Effect.gen(function* () {
    yield* Connection.connect(wallet); // the wallet prompts
    return yield* Signer.signMessage("Sign in to Example"); // the active account signs
  }).pipe(
    Effect.catchTag("SignerRejected", () => Effect.succeed(undefined)),
    Effect.provide(App),
  );
```

The program names no wallet. When the user connects another wallet, the same program signs
with that one. An app that sends as well builds its signer with
[`Signer.connected`](/reference/signer/connected), which provides both services.

### By the state of the connection

| The [state](/reference/connection/state) | `accounts` | `signMessage`, `signTypedData` |
| --- | --- | --- |
| `connected` | the state's accounts | go to that wallet, through [`Signing.wallet`](/reference/signing/wallet) built for its provider |
| `reconnecting` | the state's accounts | wait for a running [`reconnect`](/reference/connection/connect#reconnect) to end, then go as it ended. None running: `SignerError` `"Disconnected"` |
| `disconnected`, `connecting` | `SignerError` `"Disconnected"` | `SignerError` `"Disconnected"` |

As for [`Signer.connected`](/reference/signer/connected#by-the-state-of-the-connection), a
page renders the account from `Connection.changes`, and never from a failure.

## Returns

`Layer<Signer.Signer, never, Connection.Connection>`

A layer that provides the [`Signer.Signer`](/reference/signer#the-services) service alone.
It needs the [`Connection`](/reference/connection/layer) it follows, and building it cannot
fail.

## Parameters

### options.onWrongChain (optional)

- **Type:** `"switch" | "fail"`
- **Default:** `"switch"`

What happens when typed data is for another chain than the one the wallet is on: see
[`Signing.wallet`](/reference/signing/wallet#a-wallet-on-another-chain).

```ts {4}
import { Signing } from "@ethect/core";

// Never asks the wallet to change chain.
const Strict = Signing.connected({ onWrongChain: "fail" });
```

## Behavior

- **The wallet is found at each call.** Nothing is decided when the layer is built: each
  signature goes to the wallet that is connected when it is asked.
- **One signer per connection.** The signer of a wallet is built the first time something is
  signed with it, and kept for as long as that wallet is connected.
- **It goes with the wallet.** When the user disconnects or connects another wallet, the
  signer of the wallet before is dropped, and nothing listens to that wallet any more.
- **No capability.** No wallet is asked `wallet_getCapabilities`, and none is listened to for
  `accountsChanged`.
- **`accounts` asks no wallet.** They are the accounts of the state, the active one first.
- **A signature waits for a reconnection, and for nothing else.** While `reconnect` runs, a
  signature waits for it to end. With no `reconnect` running, it fails at once.
- **Nothing is thrown.** With no wallet, every function fails with a value.

## Errors

| Error | Reason | When |
| --- | --- | --- |
| `SignerError` | `"Disconnected"` | no wallet is connected: the state is `disconnected` or `connecting`, or it is `reconnecting` and no `reconnect` runs |
| `SignerError` | `"Unauthorized"` | `Signer.address`, and the stored connection of a `reconnecting` state has no account |
| anything [`Signing.wallet`](/reference/signing/wallet#errors) fails with | | the connected wallet answered it |

## Under the hood

::Trace

The `Connection` is asked which wallet is connected. The wallet is asked the rest, as
[`Signing.wallet`](/reference/signing/wallet#under-the-hood) does.

::::Requests
:::Phase{when="building the layer"}
::Request{to="program" note="nothing: no wallet is asked, no listener"}
:::
:::Phase{when="`accounts`"}
::Request{to="program" note="the accounts of a `connected` or `reconnecting` state. No request"}
::Case{when="anything else" fails="`SignerError` `&quot;Disconnected&quot;`"}
:::
:::Phase{when="`signMessage`, `signTypedData`"}
::Case{when="the state is `connected`" note="the signer of that wallet, built once for its provider: what it sends is on the page of `Signing.wallet`"}
::Case{when="the state is `reconnecting`" note="waits for the reconnect that runs, then as above"}
::Case{when="anything else" fails="`SignerError` `&quot;Disconnected&quot;`"}
:::
:::Phase{when="the wallet is disconnected, or another one is connected"}
::Request{to="program" note="the listener of its signer is removed"}
:::
::::
