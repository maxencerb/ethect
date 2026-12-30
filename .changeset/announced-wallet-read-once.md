---
"@ethect/core": patch
---

**A wallet of the list is the one that was checked.** `Wallets.browser` reads what an extension announces once, and lists what it read. It read it a second time to list it, so a name, an id or a provider that changed in between was listed with no check.
