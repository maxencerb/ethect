---
"@ethect/core": minor
---

pr: #98

`Amount` turns what a person types into the units of a contract, and back.

```ts
const amount = yield* Amount.parse("1.5", decimals); // 1500000n at 6 decimals
Amount.format(balance, decimals, { digits: 2 }); // "1.23"
```

`Amount.schema` is for a form or a `Config`. New too: `Fn.decodeCall`, `Abi.encodePacked`, `Address.fromCreate2`, `Hash.make`, `Hex.slice` and `Signature.hashTypedData`. See [Amounts](https://ethect.dev/guides/amounts/).
