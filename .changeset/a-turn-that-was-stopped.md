---
"@ethect/core": patch
---

**A payment whose request was stopped no longer holds every later payment of its account.** Cloudflare Workers stop what a request had asked, and its timers, once its visitor leaves. With one runtime for all requests, a payment stopped before its answer came kept the turn of its account: with `Signer.privateKey` and `Signer.fromSign`, no later one was ever sent until the Worker was started anew.

The next payment now notices within seven seconds, and goes on. A nonce that nothing was sent at is free again, and what may have left is asked of the node by its hash. The payment that was stopped never goes on, so two of them never have the same nonce. A signer that is only slow keeps its turn.

With `Signer.Nonces.pipelined`, what was sent above the free nonce meanwhile waits for a later payment, which takes it. The empty transaction of `gap: "fill"` now takes one of the places of `inFlight` while it is on its way.

The same goes for `Safe.signer`, and for the first operation of a smart account.
