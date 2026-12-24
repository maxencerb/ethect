---
"@ethect/core": patch
---

pr: #144

Under `Transport.fallback` and `Transport.weighted`, a lost answer to `eth_sendRawTransactionSync` stays the result when another node refuses the transaction: the first one may have it. The refusal hid it.

A member that lacks a method no longer cools down. The next one is asked for that request, and the member keeps its place for the others. It was asked last for everything, for 30 seconds. See [`Transport.fallback`](https://ethect.dev/reference/transport/fallback/).
