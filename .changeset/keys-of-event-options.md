---
"@ethect/core": minor
---

**Breaking:** `Ev.logs`, `Ev.watch` and `Ev.pages` take no option that they do not know, in options kept in a variable too. A `blockHash` given to `Ev.logs` was left out, and the latest block was read. A `toBlock` given to `Ev.watch` with no `confirmations` was left out, and the stream did not end.

```ts
const range = { address: USDC, fromBlock: 1n, toBlock: 5n };
// before: compiled, and never ended
Ev.watch(Erc20.Transfer, range);
// after: the compiler says "`toBlock` is no option of Ev.watch: Ev.pages takes it"
Ev.pages(Erc20.Transfer, range);
```
