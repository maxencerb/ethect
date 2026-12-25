---
"@ethect/core": minor
---

**`AnvilNode.placeSafe(read)` publishes Safe's contracts on a fresh anvil**, at the addresses they have on every chain: `Safe.deploy` works there with no fork. Their code is read from the package Safe publishes, which your tests install. ethect does not hold it.
