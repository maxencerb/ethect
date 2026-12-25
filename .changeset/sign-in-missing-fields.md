---
"@ethect/core": patch
---

**A sign-in whose nonce never came opens no prompt.** `Siwe.make`, `Siwe.signIn` and `Siwe.connect` wrote a nonce that is `undefined` as the text `undefined`, which the user signed and the server refused. They now fail with `SiweMalformed` first. Any other field of a wrong type does too, a date as text for one: some of them threw. An address given in its EIP-55 form is taken: it was refused as a wrong checksum.
