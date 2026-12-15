---
title: Eth.chainId
description: Returns the chain id of the network the node is on, as a number.
---

Returns the chain id of the network the node is on, as a `number`.

## Usage

```ts {7}
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Eth } from "@ethect/core/rpc";

const chainId = await Eth.chainId().pipe(
  Effect.provide(Transport.layer(anvil)),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
// 31337
```

The call works over every [transport](/guides/transports). The examples below leave the
transport out.

### Check the network

Compare the id with the one your program expects before it does anything else.

```ts {5-8}
import { Effect } from "effect";
import { Eth } from "@ethect/core/rpc";

const head = Effect.gen(function* () {
  const chainId = yield* Eth.chainId();
  if (chainId !== 1) {
    return yield* Effect.fail(`expected Ethereum mainnet, got chain ${chainId}`);
  }
  return yield* Eth.blockNumber();
});
```

### From a wallet

Over the [EIP-1193 transport](/reference/transport/eip1193) the answer is the chain the
wallet is on.

```ts {8}
import { Effect } from "effect";
import { Eip1193 } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

// The wallet's EIP-1193 provider: `window.ethereum`, or the one a wallet SDK returns.
declare const provider: Eip1193.Provider;

const chainId = await Eth.chainId().pipe(
  Effect.provide(Eip1193.layer(provider)),
  Effect.runPromise,
);
```

`Wallet.chainId` is the same function, exported from the [`Wallet`](/rpc/wallet)
namespace too. To follow the chain as the user switches it, see
[`Eip1193.chainChanged`](/reference/eip1193).

## Returns

[`Effect<number, Method.Error, Transport>`](/rpc/method#calling-a-method)

The chain id defined by EIP-155: `1` for Ethereum mainnet, `31337` for anvil.

## Parameters

None.

## Behavior

- **A `number`, not a `bigint`.** The node answers `"0x7a69"` and you get `31337`. See
  [values on the wire](/rpc/guides/values).
- **One request per call.** The result is not cached. Read it once and keep it when you need
  it often.

## JSON-RPC method

`eth_chainId`
