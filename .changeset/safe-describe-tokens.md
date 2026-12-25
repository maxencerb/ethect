---
"@ethect/core": minor
---

**`Safe.describe` says amounts of the tokens you list**, after their units. An approval without an end
is said to be `unlimited`.

```ts
const tokens = [{ address: usdc, symbol: "USDC", decimals: 6 }];
Safe.describe(transaction, [Erc20(usdc)], { tokens });
// transfer(0x7099…, 1500500000 = 1500.5 USDC) on 0xA0b8…
```
