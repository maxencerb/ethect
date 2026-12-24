---
"@ethect/core": minor
---

pr: #120

`Proof.verify` checks what `eth_getProof` answered against a state root, so that you can read a balance from a node you do not trust. See [`Eth.getProof`](https://ethect.dev/rpc/eth/get-proof/).

**Breaking:** `Eth.getProof` fails with a `CodecError` when the node answers about another account or other slots. It gave that answer before.
