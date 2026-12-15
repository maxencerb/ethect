---
title: Custom errors (Err)
description: Custom errors of a contract. Each one is a tagged error class, decoded from revert data and caught by its tag.
---

Custom errors of a contract. Each one is a tagged error class, decoded from revert data and
caught by its tag. A function that declares an error fails with it as a typed failure, in a
read and in a send.

```ts {5-7,13,19}
import { Effect, Option } from "effect";
import { Abi, Call, Err, Fn, type Address, type _ } from "@ethect/core";

// error ERC721NonexistentToken(uint256 tokenId)
class NonexistentToken extends Err.make("ERC721NonexistentToken", {
  tokenId: Abi.uint256,
}) {}

// function ownerOf(uint256 tokenId) view returns (address)
const ownerOf = Fn.view<[tokenId: _]>()("ownerOf", {
  inputs: [Abi.uint256],
  output: Abi.address,
  errors: [NonexistentToken],
});

const owner = (nft: Address.Address, tokenId: bigint) =>
  Call.read({ to: nft, data: ownerOf(tokenId) }).pipe(
    Effect.map(Option.some),
    Effect.catchTag("ERC721NonexistentToken", () => Effect.succeed(Option.none())),
  );
```

| Export | Kind | Description |
| --- | --- | --- |
| [`Err.make(name, fields)`](/reference/err/make) | function | A custom error: a class to extend, whose instances hold the fields and have the name as `_tag`. |
| [`Err.decode(errors, data)`](/reference/err/decode) | function | Revert data as one of these errors, or as a plain [`Revert`](/reference/revert). |
| [`Err.of(calls)`](/reference/err/of) | function | The errors that a set of calls declares. |
| [`Err.schema(error)`](/reference/err/schema) | function | The Schema of an error class, a custom error or one of the package's: to write a failure as JSON and read it back as its class. |
| [`Err.is(definition)`](/reference/err/is) | function | Whether a definition is an error class, and not a function or an event: what tells them apart in a record read from an ABI that is not `as const`. |
| `Err.Any` | type | Any custom error class. |
| [`Err.Class<Name, F>`](/reference/err/make#returns) | type | What `Err.make` gives: the class, with its `signature` and its `selector`. |
| [`Err.Instance<Name, F>`](/reference/err/make#returns) | type | An instance of it: an error, its fields, and its tag. |
| [`Err.Declared<E>`](/reference/err/of#returns) | type | One of the classes `Err.of` gives: a class of `E`, with its `signature` and its `selector`. |
| [`Err.Schemable`](/reference/err/schema#error) | type | An error class `Err.schema` takes. |

## Where an error is declared

A call fails with the errors its function knows. There are two places to say them.

| Declared | The error is a failure of |
| --- | --- |
| in the `errors` of a [function](/reference/fn/view#errors) | the calls of that function |
| as an entry of a [`Contract`](/reference/contract) | the calls of every function of the contract |

Revert data that is none of them is a plain [`Revert`](/reference/revert): a message, a
panic, or data that nothing reads.

## As a Schema

A class is no Schema: a program that never writes a failure ships none.
[`Err.schema(C)`](/reference/err/schema) gives its Schema, to declare in the failure of a query
or of a command. An error is written as its tag and its fields, and read back as an instance of
its class. A field is written by its Solidity type: in JSON, a `uint` is a decimal string and
an `address` is in EIP-55.

In a send, the error is the `reason` of a `TxReverted`: list the errors it may be with
[`Tx.Reverted.schema(Err.of(calls).map(Err.schema))`](/reference/tx/failures#txrevertedschema).
