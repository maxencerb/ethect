---
"@ethect/core": minor
---

`Proof.verify` checks what `eth_getProof` answered against a state root, so a balance or a slot can be read from a node you do not trust. The state root comes from one you do. It is arithmetic, with no request.

```ts
import { Eth, Proof } from "@ethect/core/rpc";

const proof = yield* Eth.getProof(token, [slot], block.number);
const { storageProof } = yield* Proof.verify(proof, block.stateRoot);
```

- It gives the proof back, or fails with `Proof.Invalid`: the `part` that does not hold, the `key` of the slot, and what to do. The balance, the nonce, the two hashes and the value of each slot have to be what the proof proves. An account or a slot that does not exist is proved absent.
- **Breaking.** `Eth.getProof` fails with a `CodecError` when the node answers about another account, or about other slots than those asked. It gave that answer before.
- `Withdrawal.prove` checks the proof of the node before it builds the call.
