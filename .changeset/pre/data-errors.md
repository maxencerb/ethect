---
"@ethect/core": minor
---

No error class is a Schema. `RpcError`, `TransportError`, `CodecError`, `Tx.Reverted`, `Tx.Dropped`, `Tx.Unsupported`, `Tx.Partial`, `Transport.UnknownChain` and `Ens.Error` are `Data.TaggedError` classes, as `AbiError`, the reverts, the signer errors and custom errors already are. `Err.schema(C)` gives the Schema of each, built the first time it is asked for.

```ts
import { Schema } from "effect";
import { Err, RpcError, Transport, Tx } from "@ethect/core";

const Failure = Schema.Union([Err.schema(Tx.Dropped), Err.schema(Transport.UnknownChain), Transport.Error]);
const Node = Schema.toCodecJson(Err.schema(RpcError.RpcError));
```

- The JSON of every error is the same as before, byte for byte, and reads back as an instance of its class.
- `Effect.catchTag`, `Effect.catchReason` on the `reason` of an `RpcError` and of a `TransportError`, `instanceof`, the fields and the messages are unchanged.
- `Call.Error` and `Transport.Error` are still Schemas, the unions of the Schemas of their errors.
- A node's error object is read as a plain value, `RpcError.Wire`, then the class is built from it, as before.
- `RpcError.Encoded` is an `RpcError` as its Schema writes it. `Tx.RevertedEncoded` names it for its `cause`.

What breaks:

- An error class in a Schema of your own: `Schema.Union([Tx.Dropped, RpcError.RpcError])` is `Schema.Union([Err.schema(Tx.Dropped), Err.schema(RpcError.RpcError)])`, and `Schema.toCodecJson(Tx.Reverted)` is `Schema.toCodecJson(Err.schema(Tx.Reverted))`.
- `Schema.is(RpcError.RpcError)` and `(typeof RpcError.RpcError)["Encoded"]`: use `instanceof` or `Predicate.isTagged`, and `RpcError.Encoded`.
- The constructors take no second argument: the `Schema.MakeOptions` they took did nothing, since `new` already checked nothing.
- `Err.schema` no longer takes a class that is a Schema: no error class of the package is one.
