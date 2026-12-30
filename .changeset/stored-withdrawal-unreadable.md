---
"@ethect/core": patch
---

[`Withdrawal.fromJson(text)`](https://ethect.dev/reference/op-stack/withdrawal/#withdrawalfromjson) is an `Effect`: a stored text that is no withdrawal fails with `Withdrawal.Unsupported`, where it was none, as if there was nothing to finalise. Before: `const kept = Withdrawal.fromJson(text)`. After: `const kept = yield* Withdrawal.fromJson(text)`. The portal of an `Unsupported` is in its reason: `error.reason.portal`.
