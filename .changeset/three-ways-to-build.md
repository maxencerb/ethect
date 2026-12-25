---
"@ethect/core": minor
---

`Address`, `Hash`, `Hex` and `Amount` build a value in the same three ways: an effect, a `Result`, and a constant that throws when the file loads. New are `Hash.makeUnsafe`, `Hex.make`, `Hex.makeResult`, `Hex.makeUnsafe` and `Amount.parseUnsafe`.

```ts
const MARKET = Hash.makeUnsafe("0xb323495f7e4148be5643a4ea4a8221eef163e4bccfdedc2a6f4696baacbc86cc");
const LIMIT = Amount.parseUnsafe("2500.50", 6); // 2500500000n
```
