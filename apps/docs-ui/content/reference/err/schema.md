---
title: Err.schema
description: Gives the Schema of an error class, a custom error or one of the package's, to write a failure as JSON and read it back as an instance of its class.
---

Gives the Schema of an error class, a custom error or one of the package's, to write a failure
as JSON and read it back as an instance of its class.

## Usage

```ts {10,14,17}
import { Schema } from "effect";
import { Abi, Err, type Address } from "@ethect/core";

class InsufficientBalance extends Err.make("ERC20InsufficientBalance", {
  sender: Abi.address,
  balance: Abi.uint256,
  needed: Abi.uint256,
}) {}

const Json = Schema.toCodecJson(Err.schema(InsufficientBalance));

declare const sender: Address.Address;
const error = new InsufficientBalance({ sender, balance: 0n, needed: 1n });
const written = Schema.encodeSync(Json)(error);
// { _tag: "ERC20InsufficientBalance", sender: "0xf39F…2266", balance: "0", needed: "1" }

const read = Schema.decodeUnknownSync(Json)(written);
read instanceof InsufficientBalance; // true
read.needed; // 1n
```

No error class is a Schema: a program that never writes a failure ships none. Declared in the
failure of a query, of a command or of an RPC, the Schema `Err.schema` gives writes an error as
its tag and its fields, and reads it back as an instance of its class, with its message.

### Several errors

A program fails with several errors: `Schema.Union` of their Schemas reads whichever was
written. [`Call.Error`](/reference/call#what-a-read-fails-with) and
[`Transport.Error`](/reference/transport) are such unions already.

```ts {7,10-14}
import { Schema } from "effect";
import { AbiError, Call, Err, Signer } from "@ethect/core";

class EnforcedPause extends Err.make("EnforcedPause", {}) {}

// What a read of the vault fails with.
const ReadFailure = Schema.Union([Err.schema(EnforcedPause), Call.Error]);

// What a signature fails with.
const SignFailure = Schema.Union([
  Err.schema(Signer.Rejected),
  Err.schema(Signer.Error),
  Err.schema(AbiError.AbiError),
]);
```

In a send, a custom error is the `reason` of a `TxReverted`: its Schema is
[`Tx.Reverted.schema`](/reference/tx/failures#txrevertedschema) of the Schemas of the errors
it may be.

### How a field is written

A field of a custom error is written by its [Solidity type](/reference/abi/types):

| Field | Plain `Schema.encode` | In JSON, through `Schema.toCodecJson` |
| --- | --- | --- |
| an integer: `uint256`, `int8`, `uint48`… | a `bigint` | a decimal string: `"1000000"` |
| `address` | text, in [EIP-55](/reference/primitives/address) | the same |
| `bool`, `string`, `bytes`, `bytesN` | as the value | the same |
| a list, a struct | each item by its type | the same |

Effect's RPC and HTTP API write JSON through `Schema.toCodecJson`. Plain `Schema.encode` gives
a `bigint`, which `JSON.stringify` refuses: write JSON yourself through `Schema.toCodecJson` too.

## Returns

`Schema.Codec<InstanceType<C>, { readonly _tag: string }>`

The Schema of the class: its type side is an instance, its encoded side the tag and the fields.
It needs no service.

## Parameters

### error

- **Type:** `Err.Schemable`

The class.

| `error` is | Its Schema writes |
| --- | --- |
| a custom error, of [`Err.make`](/reference/err/make) or [`Err.of`](/reference/err/of) | its tag and its fields, [by their Solidity types](#how-a-field-is-written) |
| [`AbiError.AbiError`](/reference/errors/abi-error) | its tag and its `message` |
| [`Revert.Reason`, `Revert.Panic`, `Revert.Unknown`](/reference/revert) | its tag and its fields: the `message`, the `code`, the `selector` and the `data` |
| [`Signer.Error`, `Signer.Rejected`](/reference/signer#failures) | its tag, its `reason` and its `message`, and its `cause` when it has one |
| [`RpcError.RpcError`](/reference/errors/rpc-error#as-a-schema) | its tag, its `code`, `message` and `reason`, and the `data` the node sent as JSON |
| [`TransportError.TransportError`](/reference/errors/transport-error#as-a-schema) | its tag, its `reason` and its `message`. Its `cause` is never written |
| [`CodecError.CodecError`](/reference/errors/codec-error#as-a-schema) | its tag, `method`, `on`, the `value` as JSON, and its `cause` as a name and a message |
| [`Tx.Reverted`](/reference/tx/failures#txreverted) | its tag and its fields, with every custom error as a `Revert.Unknown`: [`Tx.Reverted.schema`](/reference/tx/failures#txrevertedschema) lists the errors to read |
| [`Tx.Dropped`, `Tx.Unsupported`, `Tx.Partial`](/reference/tx/failures) | its tag and its fields: the receipts as a node writes them, what was sent as `Tx.pendingSchema` writes it |
| [`Transport.UnknownChain`](/reference/transport/chains) | its tag, its `chainId` and its `message` |
| [`Ens.Error`](/reference/ens) | its tag, its `reason` and its `message` |

## Behavior

- **Built the first time it is asked for, then kept.** `Err.schema(C)` gives the same Schema
  each time.
- **An address is read in any case.** It is written in EIP-55, however deep in a list or a
  struct, as every address the package writes is. Read back, it is lowercase, as a decoded
  revert holds it.
- **Reading checks every field.** An integer out of the range of its type, an address that is
  not 20 bytes, a number where a decimal string is due: the error is not read, and the failure
  is a `SchemaError`.
- **The message of a custom error is not written.** It is made from the fields, on either side.
  A field named `message` is written, as any field is.
- **Read back, an error is an instance of its class.** `instanceof`, `Effect.catchTag` and
  `Match.valueTags` see it as they do where it failed.
