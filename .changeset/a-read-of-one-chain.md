---
"@ethect/core": patch
---

Through a wallet given for no chain (`Eip1193.layer(provider)`), reads that belong together are of one chain:

- A `Call.all` that takes several requests stays on the chain it started on. Its user could move the wallet between two of them, and one array then held answers of both chains. It now fails with a `TransportError` `WrongChain`.
- What the library asks about one chain, such as the status of a transaction of a Safe, keeps its check of the chain when other reads leave at the same time. It joined their request, and was given the answer of whichever chain the wallet had moved to.
