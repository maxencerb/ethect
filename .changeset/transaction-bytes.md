---
"@ethect/core": minor
---

pr: #105

`Transaction` reads the bytes of a transaction, writes them, and finds who signed them, with no node.

```ts
const { transaction, signature } = yield* Transaction.parse(raw);
const from = yield* Transaction.sender(raw);
```

See [`Transaction`](https://ethect.dev/reference/transaction/).

**Breaking: the `chainId` and the `nonce` of an `Authorization` are `bigint`**, in what a node answers and in an `authorizationList`. A chain takes any number there, and one for chain 2^255 made a whole block fail to decode.

```ts
authorization.chainId === 0; // before
authorization.chainId === 0n; // after
```

**Breaking: `fields` takes the names of `Tx.Fields` and nothing else.** A whole transaction given there replaced the `to` and the `value` of the call.

**Breaking:** what a wallet signed for `Signer.signTransaction` is refused when it has no signature, or is not the one encoding of a transaction.
