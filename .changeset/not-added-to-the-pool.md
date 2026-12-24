---
"@ethect/core": patch
---

A `Tx.Broadcast` of your own that sends with `eth_sendRawTransactionSync` fails at once on the codes `5` and `6` of EIP-7966. They say that the transaction was not added to the pool. The signer read them as a lost answer: it sent the same bytes again for two minutes, and the wait then ended in a `Tx.Lost`.

```ts
Effect.provideService(Tx.Broadcast, { send: inOneRequest })
// before: Tx.Lost, after two minutes and more
// after:  RpcError, reason `NonceGap` or `TransactionNotReady`: nothing was sent, and the nonce is free
```

Under `Transport.fallback` and `Transport.weighted`, `eth_sendRawTransactionSync` follows the rule of `eth_sendRawTransaction`: a lost answer is never hidden by what another node refuses.

"The receipt in the same request", on the page of `Tx.Broadcast`, has an `inOneRequest` to copy, and what it saves.
