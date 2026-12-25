---
"@ethect/core": minor
---

**The error of `AnvilNode` is `AnvilNode.Error`**, as `Address.Error` and `Signer.Error`. Its tag is the same, `"AnvilError"`.

```ts
// before
type Failure = AnvilNode.AnvilError;

// after
type Failure = AnvilNode.Error;
```
