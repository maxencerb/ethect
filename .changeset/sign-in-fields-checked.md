---
"@ethect/core": patch
---

**`Siwe.make` refuses a `chainId` that is no number.** The text `"01"` was signed as it is, and a symbol threw. **`Siwe.verify` takes an `address` to expect in any case.** A session that kept it in its EIP-55 form, as text, refused the right person.
