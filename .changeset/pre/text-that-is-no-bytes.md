---
"@ethect/core": patch
---

`Fn.decodeOutput` of a `Fn.firstOf` fails with an `AbiError` for any text that is not bytes. A text with a colon could end the program with a defect.
