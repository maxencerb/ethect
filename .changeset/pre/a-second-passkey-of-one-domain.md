---
"@ethect/core": patch
---

`Passkey.create({ exclude })` refuses to make a passkey for the domain of the page when one to exclude is for a domain above it. A browser looks for the passkeys of one domain alone. When the first was made with `rpId: "example.com"` and the page at `app.example.com` gave no `rpId`, the browser found nothing, and the device made a second passkey: the person took it for a backup. It is a `Signer.Error` now, before the dialog opens, and its message names the `rpId` to give.

```ts
Passkey.create({ name, exclude: owners, rpId: "example.com" });
```
