---
"@ethect/core": patch
---

**Fixed:** a signature nobody answers holds the next one back for a minute, and no longer. A wallet is asked for one signature at a time, so that it never changes chain under a prompt. A phone that was put away, or a window that closed without a word, kept every later `Tx.submit` waiting until the page was loaded again. The first one goes on waiting, and is still answered.
