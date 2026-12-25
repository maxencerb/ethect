---
"@ethect/core": patch
---

A program that defines its contracts starts faster. The hash of a signature, the `selector` of a function or of an error and the `topic` of an event, is taken the first time it is asked for, and once for a function and its copies. In a new process, a JSON ABI of 100 functions is read in 0.4 ms instead of 2.9, and the first `Abi.parse` of five signatures takes 1.1 ms instead of 1.7. `console.log` of a function now shows its `selector` as a getter.
