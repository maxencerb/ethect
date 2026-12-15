---
title: Fn.encode
description: Encodes the data a function gives to the calldata of a call. The selector, then the arguments.
---

Encodes the data a function gives to the calldata of a call: the selector, then the
arguments.

## Usage

```ts {12}
import { Effect } from "effect";
import { Abi, Address, Fn, type _ } from "@ethect/core";

// function deposit(uint256 assets, address receiver) returns (uint256)
const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
  output: Abi.uint256,
});

const RECEIVER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const program = Fn.encode(deposit(100n, RECEIVER));

const data = await Effect.runPromise(program);
// 0x6e553f65
//   0000000000000000000000000000000000000000000000000000000000000064
//   000000000000000000000000f39fd6e51aad88f6f4ce6ab8827279cfffb92266
```

You rarely call it yourself: reading or sending a call encodes it.
[`Call.encode`](/reference/call/encode) gives the same bytes with the address and the value
of a call. `Fn.encode` is for a program that only encodes, such as a backend that hands
calldata to another: it asks no node, and a program that uses it alone ships no reader.

### An argument that does not fit

A failure is a value. It names the function, the argument and why.

```ts {10}
import { Effect } from "effect";
import { Abi, Fn, type Address, type _ } from "@ethect/core";

const deposit = Fn.nonpayable<[assets: _, receiver: _]>()("deposit", {
  inputs: [Abi.uint256, Abi.address],
});

const message = (receiver: Address.Address) =>
  Fn.encode(deposit(2n ** 256n, receiver)).pipe(
    Effect.catchTag("AbiError", (error) => Effect.succeed(error.message)),
  );
// "deposit: Cannot encode uint256, value 0 of (uint256,address):
//  1157…9936 does not fit in uint256"
```

## Returns

`Effect<Hex.Hex, AbiError | F>`

The calldata, as lowercase [hex](/reference/primitives/hex). It needs no service: no node is
asked. `F` is what the [types of your own](/reference/abi#abimaporfail) of its inputs fail with, `never` when it has none.

## Parameters

### data

- **Type:** [`Fn.Data<any, any, any>`](/reference/fn#its-data)

The data a function gives: the function called with its arguments, `deposit(100n, receiver)`.
Of any mutability. The data of a name that several functions share is that of the function
its arguments picked.

A payable function takes no `{ value }`: the value of a call is not in its calldata.

```ts {4}
import { Fn } from "@ethect/core";

const deposit = Fn.payable()("deposit", { inputs: [] });
const data = Fn.encode(deposit()); // "0xd0e30db0": the selector alone
// @ts-expect-error a value is not an argument: it is the call's
const wrong = () => Fn.encode(deposit({ value: 1n }));
```

## Behavior

- **The selector comes first**, four bytes. The arguments follow as
  [`Abi.encode`](/reference/abi/encode) writes a list of values.
- **Every argument is checked before a byte is written.** What each type checks is in
  [this table](/reference/abi/types#what-each-type-is).
- **It reads the function and the arguments, and nothing else.** The data has no address and
  no value: those are the call's.

## Errors

| Error | When |
| --- | --- |
| [`AbiError`](/reference/errors/abi-error) | an argument is not a value its type takes |
| `AbiError` | the number of arguments is not the number of inputs |
| `AbiError` | an input of the function is not a Solidity type |
| `F` | a [type of your own](/reference/abi#abimaporfail) refuses an argument, with its error |
