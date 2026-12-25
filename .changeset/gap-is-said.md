---
"@ethect/core": minor
---

**`Signer.Nonces.pipelined` asks what to do with a hole.** `gap` is required: `"fill"` or `"leave"`. It was `"fill"` when left out, so a refused transaction could make the signer send, and pay for, an empty one that nobody asked for.

What breaks: `pipelined({ inFlight: 16 })` no longer compiles. Write `pipelined({ inFlight: 16, gap: "fill" })` to keep what it did.
