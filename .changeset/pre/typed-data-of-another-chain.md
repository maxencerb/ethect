---
"@ethect/core": patch
---

A smart account and a Safe refuse typed data that is for another chain, before their owner is asked. The signature of a contract is good on the chain that the contract is on. `Signer.signTypedData` gave one for an order on another chain, and that chain refused it: the user had approved something that could not be used. It now fails with a `SignerError`, reason `ChainMismatch`, as a wallet does. Give the signer of the chain that the data is for. The account of a key (EIP-7702) still signs for any chain.
