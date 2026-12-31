---
"@ethect/core": patch
---

`Tx.prepare` no longer gives the next call of a list a nonce that an authorization takes. An authorization (EIP-7702) that the account signs for itself takes a nonce of its own: the call after it was prepared at that same nonce, and could never be mined.

- After a call with an `authorizationList`, set the `nonce` of the next one in `fields`. Without it, `Tx.prepare` fails with `Tx.Unsupported` `Signing`, which says how to count it.
- An authorization signed for another chain is refused, as a key refuses it. The chain would pass over it, and run the call without the code.
