---
"@ethect/core": patch
---

A read that reverts without data says what to look at: `count() at 0x5fbd…0aa3 reverted without data: there may be no such function there`. It is what a contract without the function gives, a typo in an address or in a name included. In a multicall, a call that had no gas left gives the same, and the message says that too: `quote(5) at 0x61ff…a4ff reverted without data, in a multicall of 40: it may have run out of gas beside the others (read it alone with Call.unbatched), or there is no such function there`. The data of a revert no declared error matches, and a long field of an error, are cut after 512 bytes in a message, and whole in the error. The words of a contract, `Error(string)`, are cut the same way inside the message of a `Tx.Reverted`: its `reason` has them all.
