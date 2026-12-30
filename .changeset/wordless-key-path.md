---
"@ethect/core": patch
---

A path that is no string, such as `null` from JSON, now gives `Mnemonic.Error` with reason `InvalidPath`. Reading it used to throw.
