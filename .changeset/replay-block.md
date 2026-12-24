---
"@ethect/core": minor
---

pr: #138

The reason of a mined revert is given when it is sure, and said to be likely when it is not. The transaction was run again once, before its block, and a wrong reason could be stated as a fact. It is now run before and after.

```ts
Effect.catchReason("TxReverted", "TxUnexplained", ({ likely }) =>
  Effect.succeed(`It failed${likely === undefined ? "" : `, maybe because of ${likely._tag}`}`),
);
```

`Tx.simulate` takes a `blockOverride`, to run calls in ten minutes. See [`Tx.Reverted`](https://ethect.dev/reference/tx/failures/#txreverted).

**Breaking: the `reason` of a `Tx.Reverted` may be a `Tx.Unexplained`.** A match over every reason needs a case, and so does a type written by hand:

```ts
// before
const reason: ExceededMaxDeposit | Revert.Revert = error.reason;
// after
const reason: ExceededMaxDeposit | Revert.Revert | Tx.Unexplained = error.reason;
```

- **Breaking:** its `cause` may be a `TransportError`. It was always an `RpcError`.
- **Breaking:** `Call.blockOverride` piped around a program reaches its simulations too.
- **Breaking:** when two calls of a list declare the same error as two classes, the reason is of the class of the call that reverted. It was the one of the first call.
- A revert asks two requests more, `eth_getBlockByHash` and a second `eth_call`.
