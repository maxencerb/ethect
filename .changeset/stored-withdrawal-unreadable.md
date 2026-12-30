---
"@ethect/core": patch
---

[`Withdrawal.fromJson(chain, text)`](https://ethect.dev/reference/op-stack/withdrawal/#withdrawalfromjson) is an `Effect`, and takes the chain the withdrawal left. A stored text that is no withdrawal, or whose portal is not the one of the chain, fails with `Withdrawal.Unsupported`. Before: `const kept = Withdrawal.fromJson(text)`. After: `const kept = yield* Withdrawal.fromJson(base, text)`. The portal of an `Unsupported` is in its reason: `error.reason.portal`.
