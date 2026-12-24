---
"@ethect/core": minor
---

A send to an address with no contract fails before anything is signed. A chain takes such a call: the transaction succeeds, does nothing, and the address keeps the ether. It is what happens to a program whose transport is on another chain than its contracts, or whose address was never set.

```text
TxNoContract: There is no contract at 0x… on chain 1 (Ethereum), so the call was not sent. Check the address and the chain of the transport. If it was just deployed, the node may not have it yet.
```

- Before the first signature, the node is asked whether there is a contract at the address of the first call: one `eth_getCode` per contract, the first time it is sent to. `Tx.plan` asks, so a click on a step that was planned waits for nothing. `Tx.submit` asks for a step that was not planned, and `Tx.send` for each later signature, when its turn comes.
- Raw bytes, ether alone, deployments, a call to the account that sends, and the addresses a chain keeps for itself, below 2^32, are not looked at. A later call of a batch is not either, since the ones before it may deploy its contract. A function at the zero address is refused, and the node is not asked.
- With no code, the node is asked twice more within a second, and for its chain: a call is refused only when it is sure. With an error from the node, or after 2 seconds in all, the call is sent as before.
- `Tx.NoContract` has the address, `to`, and the `chainId`. After a signature of the same send was mined, it is the `cause` of a `Tx.Partial`, which has the receipts. `Err.schema(Tx.NoContract)` is its Schema.
- **Breaking.** `Tx.Failure`, the `cause` of a `Tx.Partial`, and what `Tx.plan` and `Tx.submit` fail with, have one member more: a match on every tag, and a union of Schemas that lists them, need `TxNoContract`.
- **Breaking.** A typed call to an address with no code no longer goes out. To send it all the same, send its bytes: `Tx.send(yield* Call.encode(call))`.
- **Breaking.** A mock of a node that answers `0x` to `eth_getCode` stops a send. One that fails it does not. A test that counts requests sees one more.
