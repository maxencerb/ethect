---
"@ethect/core": patch
---

`TestPasskey` refuses an `rpId` that is not the domain of the page or one above it, as a browser does: a test no longer passes with a domain the app cannot use. Give the page with `origin`. It also refuses to sign for another domain than the one a passkey was made for, with `Signer.Rejected`: an app that stored the `id` and forgot the `rpId` passed its tests, and failed in a browser.
