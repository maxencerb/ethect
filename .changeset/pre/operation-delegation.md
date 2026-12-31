---
"@ethect/core": patch
---

**`UserOperation.sign` refuses an authorization when the account has no delegation.** It used to ask the owner to sign the operation and pass the authorization through. Now it fails with `Signer.Error` `Unauthorized` before the owner is asked.
