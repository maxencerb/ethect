---
"@ethect/core": patch
---

A log that a node or a gateway gives twice in one answer is one event: `Ev.logs` and `Ev.pages` gave it twice, and a balance counted from it was wrong.

`Ev.watch` gives every event on a node that counts the logs of each transaction from 0. It took two logs of a block with one index for the same one, and gave the first only. Two logs are one only when their transaction, their index and what they hold are the same.
