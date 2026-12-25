---
"@ethect/core": patch
---

**A payment from a key is no longer made twice when its first copy is mined unheard.** Chromium sends a request again by itself, a payment too, when the connection closes before the answer. The first answer the program heard was then "nonce too low". A node a few seconds behind did not show the transaction, and the signer signed the payment again at the next nonce.

The signer now signs again only when a block has another transaction of the account at that nonce. Without that proof, the send gives its hash, and the wait says what became of it. The same holds for words that nobody knows and that speak of a nonce.

Any other refusal is checked too: a node may say "insufficient funds" of a second copy, once the first one spent the funds. The node is asked whether it has the transaction and whether the nonce is used, two requests, before the send fails.

When another program used the nonce, the block says so at once: the second signature no longer waits for three seconds.
