---
"@ethect/core": minor
---

`Abi.decodeResult` and `Abi.encodePackedResult` give a `Result`, as `Abi.encodeResult` does, for code that is no effect.

```ts
const name = Abi.decodeResult(Abi.string, data); // Result<string, AbiError>
```
