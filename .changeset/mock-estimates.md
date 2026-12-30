---
"@ethect/core": patch
---

`MockProvider.node` refuses two estimates that a node refuses: one whose tip is above the most it pays for a unit of gas, and one with the id of another chain. Both were answered, so a test passed on the mock and the same send failed on anvil.
