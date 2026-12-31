---
"@ethect/ui": patch
---

`Headless.walletsOf` and `Headless.screenOf` put the last wallet used first, as the list does. An app with no networks keeps the order of its wallets when another announces itself.
