---
"@ethect/core": patch
---

**`Fee.estimate` waits for one round trip less**: 3 where it took 4. The nonce is asked beside the gas, and no longer after it. The requests are the same.
