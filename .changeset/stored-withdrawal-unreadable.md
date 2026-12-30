---
"@ethect/core": patch
---

**Breaking:** [`Withdrawal.fromJson(chain, text)`](https://ethect.dev/reference/op-stack/withdrawal/#withdrawalfromjson) is an `Effect`, and takes the chain the withdrawal left. A stored text that is no withdrawal, or whose portal is not the one of the chain, fails with `Withdrawal.Unsupported`. The portal of an `Unsupported` is in its reason.

```ts
// before
const kept = Withdrawal.fromJson(text);
error.portal;
// after
const kept = yield* Withdrawal.fromJson(base, text);
error.reason.portal;
```
