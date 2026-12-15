---
title: Fn.decode
description: Decodes what a function returned, from the bytes a node answered a call with.
---

Decodes what a function returned, from the bytes a node answered a call with.

## Usage

```ts {17}
import { Effect } from "effect";
import { Abi, Address, Fn, type _ } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

// function balanceOf(address owner) view returns (uint256)
const balanceOf = Fn.view<[owner: _]>()("balanceOf", {
  inputs: [Abi.address],
  output: Abi.uint256,
});

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const USER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

// a read written out by hand
const balance = Effect.gen(function* () {
  const data = yield* Fn.encode(balanceOf(USER));
  return yield* Fn.decode(balanceOf, yield* Eth.call({ to: USDC, data }, "latest"));
});
```

You rarely call it yourself: [`Call.read`](/reference/call/read) decodes what it reads. It is
for bytes you got another way: a trace, a simulation, a multicall of your own, or a raw read,
`Call.read({ to, data: "0x…" })`, which gives the bytes as they came.

### Several values

A function defined with `outputs` decodes to an object of them.

```ts {8}
import { Abi, Fn, type Hex } from "@ethect/core";

const getReserves = Fn.view()("getReserves", {
  inputs: [],
  outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112, blockTimestampLast: Abi.uint32 },
});

const reserves = (data: Hex.Hex) => Fn.decode(getReserves, data);
// Effect<{ reserve0: bigint, reserve1: bigint, blockTimestampLast: number }, AbiError>
```

## Returns

`Effect<A, AbiError | F>`

What the function returns, as its definition types it: the value of `output`, an object of
`outputs`, or `void`. It needs no service: no node is asked. `F` is what the
[types of your own](/reference/abi#abimaporfail) of its outputs fail with, `never` when it has none.

## Parameters

### fn

- **Type:** `Fn.Fn<string, any, A, any, any>`

The function, of any mutability: the function itself, not its data. What came back is read
by what the function returns, whatever its arguments were.

### data

- **Type:** [`Hex.Hex`](/reference/primitives/hex)

The bytes a node returned for a call of the function.

## Behavior

- **A function that returns nothing reads nothing.** The result is `void`, whatever the data.
- **No data where a value is expected is a failure.** A node answers `0x` for a call to an
  address that has no code, so the message says there may be no contract there.
  [`Call.read`](/reference/call/read) names the address.
- **The decoder is as strict as Solidity.** Data that is too short, an offset past the end, a
  `bool` that is neither 0 nor 1: each is an [`AbiError`](/reference/errors/abi-error). Bytes
  after the last value are ignored. See [`Abi.decode`](/reference/abi/decode#behavior).
- **It does not read revert data.** That is [`Err.decode`](/reference/err/decode).
- **A name that several functions share is not taken.** Each of them may return another
  thing: give the one under its signature,
  `Erc721["safeTransferFrom(address,address,uint256)"]`.

## Errors

| Error | When |
| --- | --- |
| [`AbiError`](/reference/errors/abi-error) | the data is `0x` and the function returns a value |
| `AbiError` | the data is not the ABI encoding of what the function returns |
| `AbiError` | an output of the function is not a Solidity type, or is named by a number |
| `F` | a [type of your own](/reference/abi#abimaporfail) refuses what was decoded, with its error |
