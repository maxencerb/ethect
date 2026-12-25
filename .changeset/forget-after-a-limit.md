---
"@ethect/core": patch
---

**`Tx.forget` frees the key of a batch whose time limit was over before its wallet answered.** The key said that the batch was sent, which nobody had said, and `Tx.forget` left it: when the page was closed with the prompt still open, no call under that key could ever pay. It says now that the wallet was asked, as it does after an interruption. So it does for a Safe and a smart account that did not say whether they sent.
