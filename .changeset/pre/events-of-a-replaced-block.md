---
"@ethect/core": patch
---

`Ev.logs` with `{ blockHash }` gives the events of that block, and never those of the block that replaced it.

- With the same `{ blockHash }` at both ends, the block is read by its hash: one `eth_getLogs({ blockHash })`. After
  a reorg it is still the block you named.
- An end of a longer range named by its hash has to be on the chain. When a reorg replaced it, the read fails with a
  `TransportError` that names the block in its place. `Ev.watch` and `Ev.pages` do the same for `fromBlock`.
