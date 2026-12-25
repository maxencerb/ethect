---
"@ethect/core": patch
---

**`Deposit.retry` never asks for more gas than an L2 takes.** A deposit can buy 20,000,000 gas, and any other transaction has 16,777,216 at most since the Karst upgrade. The retry of a deposit that bought more than half of that was refused by the node.
