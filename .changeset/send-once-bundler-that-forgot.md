---
"@ethect/core": minor
---

**`Tx.sendOnce` gives the operation of a smart account again when its bundler forgot it.** The signed operation is under the key. After a restart of the bundler it was waited for, and the call failed with a `Tx.Lost` two minutes later, each time. A program that was killed before the operation left had the same end.

The same bytes now go to the bundler again: at the first look of a program that did not send them, and when they were unknown for two minutes. It is one operation, which runs once. When the bundler does not take it, the call fails with the `Tx.Lost` as before, and the key stays. `Tx.wait` sends nothing, as before.
