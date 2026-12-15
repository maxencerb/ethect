---
title: Call.encode
description: Encodes a call as a transaction carries it. The address, the calldata and the value.
---

Encodes a call as a transaction carries it: the address, the calldata and the value.

## Usage

```ts {7}
import { Effect } from "effect";
import { Address, Call, Erc4626 } from "@ethect/core";

const VAULT = Address.makeUnsafe("0x5FbDB2315678afecb367f032d93F642f64180aa3");
const USER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");

const program = Call.encode({ to: VAULT, data: Erc4626.deposit(100n, USER) });

const encoded = await Effect.runPromise(program);
// {
//   to: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
//   data: "0x6e553f65000…064000…f39fd6e51aad88f6f4ce6ab8827279cfffb92266",
//   value: 0n,
// }
```

You rarely call it yourself: reading and sending a call encode it. It is for what the library
does not do for you: a transaction built by hand, a call handed to another tool, a multicall
of your own. For the calldata alone, with no address, [`Fn.encode`](/reference/fn/encode)
encodes the data of a function.

### With the JSON-RPC layer

The result is what a [transaction request](/rpc/types/transaction-request) takes.

```ts {7,8}
import { Effect } from "effect";
import { Call, type Address } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

const gasOf = (from: Address.Address, call: Call.Call<unknown, unknown>) =>
  Effect.gen(function* () {
    const { to, data, value } = yield* Call.encode(call);
    return yield* Eth.estimateGas({ from, ...(to && { to }), data, value });
  });
```

## Returns

`Effect<Call.Encoded, AbiError | F>`

`F` is what the [types of your own](/reference/abi#abimaporfail) of the function fail with,
`never` when it has none.

| `Call.Encoded` | Type | Is |
| --- | --- | --- |
| `to` | `Address.Address \| undefined` | the address called, absent for a deployment |
| `data` | `Hex.Hex` | the calldata: the selector and the arguments, or the bytes of a raw call |
| `value` | `bigint` | the ether the call carries, in wei |

It needs no service: no node is asked.

## Parameters

### call

- **Type:** `Call.Call<any, any>`

Any call: of a function that reads or writes, [raw bytes](/reference/call#raw-bytes), ether
alone, a deployment, or a state read such as `Call.blockNumber`.

## Behavior

- **This is the only place a call is encoded.** Building a call encodes nothing, and reading
  or sending one goes through this.
- **The calldata of a call of a function is what [`Fn.encode`](/reference/fn/encode) gives**
  for its data: `Fn.encode(Erc4626.deposit(100n, USER))`.
- **Raw bytes are given back as they are.** They are not read. No `data` is `"0x"`, and no
  `value` is `0n`.

## Errors

| Error | When |
| --- | --- |
| [`AbiError`](/reference/errors/abi-error) | an argument is not a value its type takes |
| `AbiError` | the number of arguments is not the number of inputs |
| `AbiError` | an input of the function is not a Solidity type |
