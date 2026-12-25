---
"@ethect/core": patch
---

**`Connection.connect` ends when the wallet goes silent after its user approved.** It asks the wallet for its chain then, and waited for that answer with no limit: the page said `Connecting` for good. It now fails with `SignerError` `Unknown` after 10 seconds, the state is the one before, and the user can click again. The prompt itself still has no limit.
