---
"@ethect/core": patch
---

`Delegation.erc7821(contract).encode` takes `opData`, the bytes that a contract of ERC-7821 reads beside the calls. With a signature there, somebody else sends the batch and pays its gas. `encodeBatches` writes several batches in one call. See [`opData`](https://ethect.dev/reference/delegation/batching/#opdata).

```ts
const { encode } = Delegation.erc7821(contract);
yield* Tx.send({ to: account, data: yield* encode(calls, { opData }) });
```
