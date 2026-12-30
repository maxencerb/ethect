---
"@ethect/core": patch
---

**A page that cannot read `navigator.locks` gets a `Tx.OnceError`.** The wallet is never asked, even when the browser throws as the page looks for its locks.
