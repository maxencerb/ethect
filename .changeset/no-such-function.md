---
"@ethect/core": patch
---

A read that reverts without data says what to look at: `count() at 0x5fbd…0aa3 reverted without data: there may be no such function there`. It is what a contract without the function gives, a typo in an address or in a name included. The data of a revert no declared error matches, and a long field of an error, are cut after 512 bytes in a message, and whole in the error.
