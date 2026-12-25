---
"@ethect/core": patch
---

`Keystore.decrypt` wipes the bytes of the key whenever it is interrupted. An interrupt that came between the end of AES and the check of the address left them in memory.
