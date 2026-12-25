---
"@ethect/core": patch
---

pr: #147

**Breaking:** typed data with a field whose name is empty, or holds a parenthesis or a comma, is refused before anybody signs. A type name of thousands of characters is refused at once, and typed data with thousands of structs is hashed at once: both could stop a program for many seconds.
