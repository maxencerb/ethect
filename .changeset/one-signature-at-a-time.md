---
"@ethect/core": patch
---

**Fixed:** a signature nobody answers holds the next one back for a minute, and no longer. A wallet is asked for one signature at a time, so that it never changes chain under a prompt. A phone that was put away, a window that closed without a word, or a switch nobody answered kept every later `Tx.submit` waiting until the page was loaded again. The first one goes on waiting, and is still answered.

A wallet is still not moved while it shows a request for the chain it is on: Rainbow would send that one on the other chain once its user approves it. A signature for another chain fails then with `SignerError` `"RequestPending"`, until the user answers the first one, or closes it. Loading the page again does not close it in the wallet.
