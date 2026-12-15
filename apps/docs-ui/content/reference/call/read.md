---
title: Call.read
description: Reads a call, { to, data }. It gives what the function returns, or fails with the error it reverts with. Raw bytes give the bytes returned.
---

Reads a call, `{ to, data: Erc20.balanceOf(owner) }`. It gives what the function returns, or
fails with the error it reverts with. Raw bytes give the bytes returned.

## Usage

```ts {12,14}
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Call, Erc20, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const USER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const program = Effect.gen(function* () {
  // a call: the token's address, and the data of `balanceOf`. Nothing is sent
  const balance = { to: USDC, data: Erc20.balanceOf(USER) };
  const now = yield* Call.read(balance);
  // the same read, at a past block
  const before = yield* Call.read(balance, { block: 19_000_000n });
  return now - before;
});

const change = await program.pipe(
  Effect.provide(Transport.layer(mainnet)),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
```

A call is data, and `Call.read` is the effect that reads it. The examples below leave the
transport out.

### As another sender

`from` is the `msg.sender` the contract sees. A view that depends on who asks needs it:
without it, a read that merged with others is called by Multicall3.

```ts {4}
import { Call, Erc20, type Address } from "@ethect/core";

const asUser = (token: Address.Address, user: Address.Address) =>
  Call.read({ to: token, data: Erc20.balanceOf(user) }, { from: user });
```

### Over a state that does not exist

`stateOverride` replaces the balance, the code or the storage of accounts for the time of the
read. Nothing is written to the chain.

```ts {6-8}
import { Call, Erc20, type Address, type Hex } from "@ethect/core";

// What would the balance be if this slot of the token held one million?
const whatIf = (token: Address.Address, user: Address.Address, slot: Hex.Hex) =>
  Call.read({ to: token, data: Erc20.balanceOf(user) }, {
    stateOverride: {
      [token]: { stateDiff: { [slot]: "0xf4240" } },
    },
  });
```

### A declared error

A function fails with the [errors it declares](/reference/fn/view#errors), and with those
[its contract declares](/reference/contract#errors-of-a-contract), as typed failures. Catch
one by its tag.

```ts {5,9-10}
import { Effect, Option } from "effect";
import { Abi, Call, Contract, Erc721, type Address } from "@ethect/core";

// ERC-721 declares no error. This adds the one the collection reverts with.
const Nft = Contract.extend(Erc721, Abi.parse(["error ERC721NonexistentToken(uint256 tokenId)"]));

const owner = (nft: Address.Address, tokenId: bigint) =>
  Call.read({ to: nft, data: Nft.ownerOf(tokenId) }).pipe(
    Effect.map(Option.some),
    Effect.catchTag("ERC721NonexistentToken", () => Effect.succeed(Option.none())),
  );
```

### Raw bytes

[Raw bytes](/reference/call#raw-bytes) are read as they come back: a `Hex.Hex`, not decoded.
They declare no error, so a revert is a plain [`Revert`](/reference/revert).

```ts {5}
import { Call, type Address, type Hex } from "@ethect/core";

// calldata built elsewhere: the bytes it returns
const raw = (target: Address.Address, data: Hex.Hex) =>
  Call.read({ to: target, data });
// Effect<Hex, Call.Error, Transport>
```

### The state of the chain

[`Call.blockNumber`](/reference/call/state) and its kind are calls: `Call.read` reads them as
any other. Alone, the read is the plain method, here `eth_blockNumber`. Beside other reads, it
is one more call of their `eth_call`, and of their block.

```ts {5,7}
import { Call, type Address } from "@ethect/core";

const now = (user: Address.Address) => [
  // eth_blockNumber
  Call.read(Call.blockNumber),
  // eth_getBalance, at the last finalized block
  Call.read(Call.balance(user), { block: "finalized" }),
];
```

## Returns

`Effect<A, E | F | Call.Error, Transport>`

What the function returns, as its definition types it. `E` is the errors the function
declares, `F` what its [types of your own](/reference/abi#abimaporfail) fail with (`never`
when it has none), and `Call.Error` is what any read can fail with: see [Errors](#errors).

`Effect<Hex.Hex, Call.Error, Transport>` for raw bytes: the bytes that came back.

## Parameters

### call

- **Type:** `Call.Read<A, E> | Call.Raw`

A call that reads: the data of a `view` or a `pure` function at an address,
`{ to, data: Erc20.balanceOf(owner) }`, or raw bytes, `{ to, data: "0x…" }`. A state read such
as `Call.blockNumber` is one too. A call of a function that writes is not read: it does not
compile. See [what a call holds](/reference/call#what-a-call-holds).

### options.block (optional)

- **Type:** [`BlockId.BlockId`](/rpc/types/block-id)
- **Default:** the block of [`Call.withBlock`](/reference/call/with-block), else `"latest"`

The block to read at: a number, a tag, or an object that names the block by its hash.

```ts {6-7}
import { Call, Erc20, type Address } from "@ethect/core";

const settled = (token: Address.Address, user: Address.Address) => {
  const balance = { to: token, data: Erc20.balanceOf(user) };
  return [
    Call.read(balance, { block: "finalized" }),
    Call.read(balance, { block: { blockHash: `0x${"ab".repeat(32)}` } }),
  ];
};
```

### options.from (optional)

- **Type:** [`Address.Address`](/reference/primitives/address)

The sender of the call: what the contract sees as `msg.sender`. With `from`, the read is sent
alone, as that account.

Without it, the sender depends on how the read left:

| The read | `msg.sender` |
| --- | --- |
| [merged with others](/reference/call/batching#what-joins-a-group), which is the default | Multicall3, `0xcA11bde05977b3631167028862bE2a173976CA11` |
| was sent alone: `batch: false`, a `gas` or an override, nothing to merge with | the one the node picks, most often the zero address |

### options.gas (optional)

- **Type:** `bigint`

The gas the call may use. Without it the node applies its own cap.

### options.stateOverride (optional)

- **Type:** [`StateOverride.StateOverride`](/rpc/types/state-override)

State to pretend is on chain, per account: `balance`, `nonce`, `code`, and `state` or
`stateDiff`. Not every node takes one.

### options.blockOverride (optional)

- **Type:** [`BlockOverride.BlockOverride`](/rpc/types/block-override)

Fields of the block to pretend: `number`, `time`, `baseFeePerGas`, and others. Fewer nodes take
one than take a state override.

### options.batch (optional)

- **Type:** `boolean`
- **Default:** `true`

`false` keeps the read out of any batch: it is sent as an `eth_call` of its own.

## Behavior

- **Five steps, and nothing else.** The call is encoded. The request is built. The
  [reader](/reference/call/reader) is asked. A revert is decoded with the errors of the
  function. What came back is decoded as what the function returns, or given as it is for raw
  bytes.
- **A read with `from`, `gas` or an override is never batched.** A batch is one call from one
  sender, over one state. The request says so, whatever `batch` is.
- **The block is decided before the reader is asked.** The option wins over `Call.withBlock`,
  which wins over `"latest"`.
- **Nothing is sent when the arguments do not encode.** The read fails with an `AbiError`
  first.
- **A function that returns nothing reads nothing.** Its result is `void`, whatever came back.
- **One read alone is one request**, sent a microtask after it is issued, once the reads
  issued together are in: those [merge into one](/reference/call/batching). Two `yield*` in a
  row are two requests.
- **A state read alone is the plain method.** `Call.read(Call.blockNumber)` asks
  `eth_blockNumber`. Merged with other reads, it is a getter of Multicall3 in their `eth_call`:
  see [`Call.blockNumber`](/reference/call/state).

## Errors

| Error | When |
| --- | --- |
| an error the function declares | the call reverted with it |
| [`Revert.Reason`](/reference/revert) | the call reverted with a message: `require(…, "…")` |
| [`Revert.Panic`](/reference/revert#panic-codes) | an assertion, an overflow, a division by zero |
| [`Revert.Unknown`](/reference/revert#what-is-unknown) | the call reverted with data the function does not declare, or with none |
| [`AbiError`](/reference/errors/abi-error) | an argument is not a value its type takes: nothing was sent |
| `AbiError` | nothing came back and the function returns a value: there may be no contract at that address |
| `AbiError` | what came back is not the encoding of what the function returns |
| the error of a [type of your own](/reference/abi#abimaporfail) | it refuses an argument, and nothing was sent, or what came back |
| [`RpcError`](/reference/errors/rpc-error) | the node answered with an error that is not a revert |
| [`TransportError`](/reference/errors/transport-error) | the node could not be reached, or did not answer |

## Under the hood

::Trace

One service is asked: [`Call.Reader`](/reference/call/reader), which asks the `Transport`.
For a read that nothing joined, or with [`Call.direct`](/reference/call/reader#direct):

::::Requests
:::Phase{when="`Call.read(call, options)`"}
::Request{to="program" label="encode" note="selector + arguments. No request"}
::Request{to="node" label="Call.Reader" method="eth_call({ to, data, from?, gas? }, block, stateOverride?, blockOverride?)"}
::Case{when="a revert: the node answers an error with the revert data" note="decoded with the errors of the function. No request"}
::Request{to="program" label="decode" note="what the function returns. No request"}
:::
::::

| Options | Request |
| --- | --- |
| none | `eth_call({ to, data }, "latest")` |
| `block: 19_000_000n` | `eth_call({ to, data }, "0x121eac0")` |
| `from`, `gas` | `eth_call({ to, data, from, gas }, "latest")` |
| `stateOverride` | `eth_call({ to, data }, "latest", { [address]: { … } })` |
| `blockOverride` | `eth_call({ to, data }, "latest", {}, { … })` |
