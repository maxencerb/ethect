---
"@ethect/core": patch
---

Signing with `Signer.privateKey` is about four times faster, and serialising a transaction four to six times. Nothing a program sees changes: the same bytes, the same signatures, the same failures with the same messages.

- `Signer.privateKey` no longer recovers its own signatures. The key its address was derived from signs, and the curve gives the parity with the signature, so the recovery that followed only found the address again, at three times the cost of signing. A signature from `Signer.make` or `Signer.fromSign` is still recovered: a device or a KMS on the wrong account fails with `"InvalidKey"` before a node sees the transaction. Measured: a message or typed data signed in 0.22 ms instead of 0.93 ms, and `Tx.submit` over a provider in 0.39 ms instead of 1.17 ms.
- A transaction is hashed once to be signed: `Signer.fromSign` is given the digest the signer hashed instead of hashing it again, and the hash of a signed transaction is taken from its bytes instead of from its hex read back.
- RLP measures a list, then writes it into one buffer; hex digits are read through a table; an integer is written through `toString(16)`. Serialising a transaction is within 1.03 to 1.18 times viem's time instead of 4.6 to 7.3, RLP is faster than viem's, and EIP-712 digests take 1.7 to 1.8 times less time than before.
