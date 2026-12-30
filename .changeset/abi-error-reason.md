---
"@ethect/core": minor
---

An `AbiError` has a `reason`: `Effect.catchReason("AbiError", "OutOfRange", () => tooBig)` handles an amount that its type does not hold, and nothing else. [Six reasons](https://ethect.dev/reference/abi/error/#reasons) say why a value or bytes are refused. The messages are the same.

**Breaking:** for a program that makes one by hand, or that keeps one as JSON.

| Before | Now |
| --- | --- |
| `new Abi.Error({ message })` | `new Abi.Error({ reason: { _tag: "InvalidValue" }, message })` |
| `{ "_tag": "AbiError", "message": "…" }` | `{ "_tag": "AbiError", "reason": { "_tag": "InvalidValue" }, "message": "…" }` |
