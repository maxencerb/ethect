---
"@ethect/core": patch
---

A program does less when it defines its contracts. The hash of a signature, the `selector` of a function or of an error and the `topic` of an event, is taken the first time it is asked for, and once for a function and its copies. `console.log` of a function now shows its `selector` as a getter.
