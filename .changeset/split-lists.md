---
"@ethect/core": patch
---

A list whose calls cannot go together is sent one by one on the chain it was planned for. `Tx.send` planned it again, and a wallet that its user had moved in the meantime paid on the other chain. It is now asked to switch back.
