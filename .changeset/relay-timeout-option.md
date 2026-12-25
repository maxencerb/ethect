---
"@ethect/walletconnect": minor
---

A `requestTimeout` that is no duration, as `Relay.webSocket(url, { requestTimeout: "120" })`, stopped the program, and one of 0 failed each call at once. Each call now fails with the reason `InvalidOption`, which says what a duration is, and no socket is opened.
