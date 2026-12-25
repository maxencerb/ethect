---
"@ethect/core": patch
---

ENS: a text of any length typed as a name is looked up, or refused with an `Ens.Error`. One of tens of thousands of labels, such as a book pasted in a form, or a letter with a hundred thousand accents, ended the program with a `RangeError`.

**What looks like an address is no longer "a name with no address".** `Ens.address("0x1234")`, or an address with a mistyped letter, gave `Option.none()`, so a form said "This name has no address" to somebody who had mistyped one. Every function that takes a name now fails with an `Ens.Error` `InvalidName`, whose message is the one of `Address.make`: "A character of 0xD8dA… is wrong: its capital letters are not those of its checksum. Copy it again". Nothing is asked.

- That is what has no dot and starts with `0x`, or is 40 hex digits or more. `0x1234.eth` is a name.
- A whole address is refused too: "0xd8da… is an address, not a name".
