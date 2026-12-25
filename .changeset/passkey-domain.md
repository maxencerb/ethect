---
"@ethect/core": patch
---

`TestPasskey` refuses an `rpId` that is not the domain of the page or one above it, as a browser does: a test no longer passes with a domain the app cannot use. Give the page with `origin`.
