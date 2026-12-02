---
"@ethect/core": minor
---

Custom errors, `Tx.Reverted` and `Tx.Partial` are classes that are their own Schema. Declared in the failure of a command, a revert crosses a wire with its reason, read back as an instance of its class: `Effect.catchReason("TxReverted", "ERC4626ExceededMaxDeposit", …)` matches it on either side.

- `Err.make` gives an `Err.Class<Name, F>`: the class and its Schema. A field is written by its Solidity type: in JSON, through `Schema.toCodecJson`, an integer is a decimal string and an `address` is in EIP-55, however deep in a list or a struct. Read back, an address is taken in any case. Reading checks every field.
- A field named `_tag` is dropped: the tag is the error's name.
- `Tx.Reverted.schema(errors)` gives a `Tx.RevertedSchema<E>`: the Schema of a revert whose reason is one of `errors`, or a plain `Revert`. `Tx.Reverted` alone lists no error. A custom error the list does not name is written as a `Revert.Unknown`, with the revert data it was read from, which `Err.decode` reads back. The `cause` is written as an `RpcError`, the receipts as a node writes them.
- `Err.of(calls)` gives `ReadonlyArray<Err.Declared<E>>`, classes that are their Schema: `Tx.Reverted.schema(Err.of(calls))`.
- The `sent` of a `Tx.Partial` is written as `Tx.pendingSchema` writes a pending. A `Tx.Handle` is not read as `sent`.
- New types: `Err.Class`, `Err.Instance`, `Err.Listed`, `Err.Declared`, `Tx.RevertedSchema`, `Tx.RevertedEncoded` and `Tx.ReasonEncoded`.
- `new` checks nothing: with fields of their types, it never throws.
