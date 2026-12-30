---
"@ethect/core": patch
---

`Connection.fromCookie` and `Connection.toCookie` take the defaults for missing or invalid cookie attributes from JavaScript. A state that cannot be written is stored as disconnected.
