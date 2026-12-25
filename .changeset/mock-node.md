---
"@ethect/core": minor
---

**`MockProvider.node()` takes a transaction with no node, and `MockProvider.read` answers a contract.** A test of a send no longer writes a handler for the block, the fees, the nonce, the estimate and the receipt.

```ts
const provider = MockProvider.make([
  MockProvider.read(Erc20.balanceOf, (owner) => Effect.succeed(7n)),
  ...MockProvider.node(),
]);
```

- It keeps balances, nonces and blocks, and refuses what a node refuses: a nonce that was used, too little gas, a fee below the base fee, another chain, more ether than the account has once all that waits is paid. It runs no contract: `outcome` says what a transaction did, and keeps it pending until it is known.
- `outcome` is the place to check what was sent: an assertion that does not hold in it ends the send, with its message.
- Reads made together are answered one by one, unless a handler of `eth_call` takes the whole call.
