---
"@ethect/core": minor
---

pr: #145

A send to an address with no contract fails before anything is signed. A chain takes such a call: it succeeds, does nothing, and keeps the ether. It happens when the transport is on another chain than the contract.

```text
TxNoContract: There is no contract at 0x… on chain 1 (Ethereum), so the call was not sent. …
```

It is one `eth_getCode`, the first time a contract is sent to. [`Tx.NoContract`](https://ethect.dev/reference/tx/failures/#txnocontract) says which calls are looked at.

- **Breaking:** `Tx.Failure`, and what `Tx.plan` and `Tx.submit` fail with, have one member more. A match on every tag needs `TxNoContract`.
- **Breaking:** to send a typed call to an address with no code all the same, send its bytes: `Tx.send(yield* Call.encode(call))`.
- **Breaking for a test:** a mock of a node that answers `0x` to `eth_getCode` stops a send, and a list of requests has one more.
