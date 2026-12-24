---
"@ethect/core": minor
---

pr: #120

`Proof.verify` checks what `eth_getProof` answered against a state root, so that you can read a balance from a node you do not trust. See [`Eth.getProof`](https://ethect.dev/rpc/eth/get-proof/).

**Breaking:** `Eth.getProof` gives one proof for each slot you ask for, in that order, and its `key` has 32 bytes. Both were as the node wrote them: compare with the whole slot. When the node answers about another account or other slots, it fails with a `CodecError`. It gave that answer before.
