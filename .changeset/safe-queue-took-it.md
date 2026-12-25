---
"@ethect/core": patch
---

**A queue of a Safe that took a transaction, and then answers nothing more, may have it.** The service said that it had the transaction already, or did not repeat it, and was asked for it: when that failed, with too many requests for one, the failure said that nothing was proposed. `Tx.isUnsent` was `true`, and the next click proposed the payment again at the next nonce: the owners had two to sign.

`mayHaveIt` is `true` there now. `Safe.propose` gives the handle with `queued: "Unknown"`, and `Safe.signer` its pending.
