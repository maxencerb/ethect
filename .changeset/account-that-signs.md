---
"@ethect/core": patch
---

**A send keeps the account that agreed to its fee limit.** When the first account changed during a send, the next one could send without that limit. `Signer.all` also checks the signer it is about to ask. A wallet that just gained the account of a key cannot pass over a maximum, a delegation or `onSigned`.

`Signer.signTransaction` refuses a maximum with a wallet before asking for its accounts. An extra `isChecked` field can no longer make `Tx.submit` skip its checks.
