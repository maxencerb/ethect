---
title: Connection.switchChain
description: Asks the connected wallet to change chain. Given a Chain, a wallet that does not know the chain is offered to add it.
---

Asks the connected wallet to change chain. Given a [`Chain`](/reference/chain), a wallet that
does not know the chain is offered to add it.

## Usage

```ts {6}
import { Effect } from "effect";
import { Connection } from "@ethect/core";

// The wallet is on a chain this app has no node for: a button brings it to Base.
const toBase = Effect.gen(function* () {
  yield* Connection.switchChain(8453);
  return yield* Connection.get;
  // { status: "connected", wallet: "io.metamask", accounts: ["0x…"], chainId: 8453 }
}).pipe(
  Effect.catchTag("SignerRejected", () => Connection.get), // the user refused: the state is as it was
);
```

When it succeeds, the wallet is on that chain and the state says so.

### With a Chain

A wallet only switches to a chain it knows. Give the chain itself, and a wallet that does not
know it is offered it first.

```ts {5}
import { Connection } from "@ethect/core";
import { base } from "@ethect/core/chains";

// A wallet that knows Base switches. One that does not is asked to add it, then to switch.
const toBase = Connection.switchChain(base);
```

| The wallet | `switchChain(8453)` | `switchChain(base)` |
| --- | --- | --- |
| knows the chain | switches | switches. The chain is not offered |
| does not know it | fails with `SignerError` `"UnknownChain"` | is offered the chain, then switches |

[`@ethect/core/chains`](/reference/chains) has a few chains ready. One that is not there is
written with [`Chain.make`](/reference/chain):

```ts {5-11,13}
import { Chain, Connection } from "@ethect/core";

// What the wallet shows the user, and where it will send their requests:
// public URLs only.
const katana = Chain.make({
  id: 747474,
  name: "Katana",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpc: { http: ["https://rpc.katana.network"] },
  explorers: [{ name: "Katanascan", url: "https://katanascan.com" }],
});

const toKatana = Connection.switchChain(katana);
```

| The wallet is given | From |
| --- | --- |
| `chainId`, `chainName`, `nativeCurrency` | `id`, `name`, `nativeCurrency` |
| `rpcUrls` | `rpc.http`, every URL |
| `blockExplorerUrls` | the `url` of each of `explorers`, left out when there is none |

The transport of your program is never given to the wallet. A chain piped into
`Transport.http(url)` is offered with its public URLs, and not with `url`, which may hold a
key.

### What it is for

A send does not need it. With [`Signer.connected`](/reference/signer/connected), a
transaction for another chain than the wallet's asks the wallet to switch by itself.
`switchChain` is for a button: the wallet is on a chain your app does not support, and you
offer the way back.

## Returns

`Effect<void, Signer.Rejected | Signer.Error, Connection.Connection>`

Nothing. The new chain is in the [state](/reference/connection/state).

## Parameters

### chain

- **Type:** `number | Chain.Any`

The chain to switch to: its id, or [the chain itself](/reference/chain), from
[`@ethect/core/chains`](/reference/chains) or from `Chain.make`. Only a `Chain` says enough
for a wallet to add it.

## Behavior

- **The wallet is asked where it is afterwards.** Not every wallet says that it changed
  chain. After the switch, `eth_chainId` is asked, and the state has that answer.
- **A switch is checked.** A wallet that answers yes and is still on another chain fails with
  `SignerError` `"ChainMismatch"`. The state then has the chain the wallet is on.
- **A chain is offered once.** A wallet that still does not know the chain after it was
  offered fails with `"UnknownChain"`.
- **A refusal changes nothing.** Whether the user refuses to switch or to add the chain, the
  failure is `SignerRejected` and the state is as it was.
- **It waits for a reconnection.** While the state is `reconnecting` and
  [`reconnect`](/reference/connection/connect#reconnect) runs, it waits for it to end.
- **The chain of your program does not move.** Reads still go to the node of your
  [`Transport`](/reference/transport). To read on the wallet's chain, write
  `Transport.on(state.chainId)`, under [`Transport.chains`](/reference/transport/chains).

## Errors

| Error | Reason | When |
| --- | --- | --- |
| `SignerRejected` | | `4001`: the user refused to switch, or to add the chain |
| `SignerError` | `"Disconnected"` | no wallet is connected, or it answered `4900`, `4901` |
| `SignerError` | `"UnknownChain"` | `4902`: the wallet does not know the chain, and no `Chain` was given. `cause` is the wallet's error |
| `SignerError` | `"ChainMismatch"` | the wallet said it switched, and is on another chain |
| `SignerError` | `"Unknown"` | any other answer, with the wallet's error as `cause`, or the `CodecError` of an answer that cannot be read |

## Under the hood

::Trace

Only the wallet is asked.

::::Requests
::Request{to="wallet" method="wallet_switchEthereumChain({ chainId })"}
:::Case{when="4902, and a `Chain` was given"}
::Request{to="wallet" method="wallet_addEthereumChain({ chainId, chainName, nativeCurrency, rpcUrls, blockExplorerUrls })"}
::Request{to="wallet" method="wallet_switchEthereumChain({ chainId })" note="again"}
:::
::Case{when="4902, and only an id" fails="`SignerError` `&quot;UnknownChain&quot;`"}
::Case{when="4001" fails="`SignerRejected`"}
::Request{to="wallet" method="eth_chainId" note="where the wallet is now: the state has it"}
::Case{when="another chain than asked" fails="`SignerError` `&quot;ChainMismatch&quot;`"}
::::
