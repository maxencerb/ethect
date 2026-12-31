---
"@ethect/core": patch
---

A passkey whose stored `id` is not in base64 for URLs fails with a `Signer.Error` that says so and shows the id, before the browser is asked. It was the browser's sentence about a string that is not correctly encoded. An id in plain base64, with `+` or `/`, signed before and is refused now. Browsers give base64 for URLs, so only a program that wrote the id again itself has one: write `-` for `+`, and `_` for `/`.
