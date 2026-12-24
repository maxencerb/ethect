---
"@ethect/core": patch
---

Typed data that declares thousands of structs is hashed at once. The type of every struct was hashed, used or not: 4,800 of them took 15 seconds. It is now hashed once, when a value of that struct is met. The digest is the same.
