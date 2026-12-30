---
"@ethect/core": patch
---

A passkey whose stored `id` is not in base64 for URLs fails with a `Signer.Error` that says so and shows the id, before the browser is asked. It was the browser's sentence about a string that is not correctly encoded.
