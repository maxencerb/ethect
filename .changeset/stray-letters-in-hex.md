---
"@ethect/core": patch
---

`Hex.toBytes` refuses every character that is no hex digit, whatever the length. On Node 26, in a hex of more than 64 bytes, it read some letters of other alphabets as digits, so `Transaction.serialize` and `Transaction.hash` could write other calldata than the text showed.
