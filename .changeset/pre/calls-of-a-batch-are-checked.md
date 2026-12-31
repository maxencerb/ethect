---
"@ethect/core": patch
---

A call of a batch is checked as a call on its own is. An amount that is no `uint256`, an address of another length and data that is not whole bytes are refused before anything is signed, and the message says which call it is: `calls[1] sends -1 wei, which is no uint256`. An amount above `uint256` used to be written with its last 256 bits, which is another amount.

- `Safe.prepare` and the signer of a Safe, for several calls: a `Safe.Error` with the reason `Unreadable`, and a `Signer.Error` from the signer.
- `encode` of the delegates of `Delegation`, and the smart accounts that run one of them: an `AbiError`.

`Delegation.batching` refused such a call already, and says it as before.
