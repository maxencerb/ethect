---
"@ethect/core": patch
---

When the node loses a payment, a signer with a key sends it to the node again. It stops as soon as you send something else at that nonce. Before, it could go on for three seconds more, and the node then took the first payment back when that one had the higher fee: it was made in the place of the one you sent since. See [what the node forgets](https://ethect.dev/reference/signer/nonces/#what-the-node-forgets).
