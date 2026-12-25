---
"@ethect/core": patch
---

Answers that some nodes give no longer stop a program with a `CodecError`.

- **Struct logs of geth 1.16.0 and before**, and of the clients made from it: `Debug.traceTransaction(hash)` failed on the first `SSTORE`, whose storage has no `0x`. What is decoded has it.
- **`Tx.simulate` and `Eth.simulateV1` on Monad**, when a call reverts: its error has a message and no code. It is read as a revert, with the code -32000.
- **`Eth.getProof`** on a node that writes `null` for a proof it has none of: the proof is `[]`, and `Proof.verify` refuses it where one was needed.
- **Small numbers as JSON numbers**: `Net.peerCount` (Stable, Injective), `Txpool.status` (Rootstock), the nonces of a `prestateTracer`, which Filecoin writes in hex. `Eth.protocolVersion` also reads a decimal (Tenderly).
