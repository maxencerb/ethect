---
"@ethect/core": patch
---

pr: #151

Small things that a program may meet:

- **Breaking:** `Anvil.increaseTime`, `Evm.increaseTime`, `Anvil.setBlockTimestampInterval` and `Anvil.mine` take a `number`: `Anvil.increaseTime(3600)`, where it was `3600n` (#155).
- **Breaking for a test:** the id of a batch of a wallet does not come from Effect's `Random`. Where `Random.withSeed` fixed it, give an `id` to `Tx.submit`.
- A list that `Tx.send` sends one by one stays on the chain it was planned for, when the user moves their wallet meanwhile.
- An error that holds the address of an app with "revert" in it, such as `https://revert.finance`, is no longer taken for a revert.
- The messages of `Address` and `Hex` write a character that does not show as its code, and quote no text that can be a private key.
- `AnvilNode` gives anvil 30 seconds to start, and `startTimeout` changes it.
