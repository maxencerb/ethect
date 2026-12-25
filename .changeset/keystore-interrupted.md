---
"@ethect/core": patch
---

An interrupt, at any step, leaves none of the bytes that `Keystore.decrypt`, `Keystore.encrypt` and `Mnemonic.signer` make of a key, a password or a seed. `decrypt` left the key when it was interrupted between the end of AES and the check of the address, and `Mnemonic.signer` the seed before the first key was derived. `Mnemonic.make` and `Mnemonic.generate` wipe the random bytes a phrase is made of.
