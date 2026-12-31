---
"@ethect/core": patch
---

`Keystore.decrypt` refuses a file with both `address` and `Address`, or any two spellings of that field, with `InvalidFile`. An empty second one kept the address of the key from being checked.
