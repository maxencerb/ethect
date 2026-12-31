---
"@ethect/core": patch
---

`Ens.layer()` over a wallet given for no chain (`Eip1193.layer(provider)`) reads the names of Ethereum and no others. The Universal Resolver has the same address on Sepolia and Holesky, where anybody registers `vitalik.eth` for nothing: once the user had moved the wallet there, a name led to the address of a stranger. A lookup now fails with a `TransportError` `WrongChain` until the wallet is back. With a `resolver` of your own, the names are those of the chain the wallet is on, as before.
