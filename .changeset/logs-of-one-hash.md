---
"@ethect/core": patch
---

`Ev.logs` keeps asking by hash after it checks `requireCanonical`. A reorg between the check and the request could give the events of the block that took its place. Over a longer range, the read fails if a log shows that an end named by hash changed.
