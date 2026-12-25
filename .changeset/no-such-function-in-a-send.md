---
"@ethect/core": patch
---

A send, an estimate and a simulation that revert without data say what to look at, as a read does: `deposit(5, 0xf39f…) at 0x5fbd…0aa3 reverted without data: there may be no such function there, or it refuses without saying why`. When the node says why, such as an invalid opcode, the message still ends with that.
