---
"@ethect/core": patch
---

Events read through a wallet given for no chain (`Eip1193.layer(provider)`) are of one chain, the one the wallet is on as the read starts. Once its user had moved it:

- `Ev.watch` took back the last events and went on with those of the same address on the next chain;
- `Ev.pages` gave a page that `replaces` all that was saved;
- `Ev.logs`, read in pieces, could hold events of both chains, and `Block.at` could give a block of the other one.

Each now fails with a `TransportError` `WrongChain`. `Block.watch` still follows the wallet.
