---
"@ethect/core": minor
---

`Hex.fromBigInt` writes a number as hex, with a size and a sign when asked. `Hex.toBigInt` reads it back. A number that does not fit fails, and nothing is cut. Both have a `Result` form.

```ts
yield* Hex.fromBigInt(436n); // "0x1b4"
yield* Hex.fromBigInt(-60n, { size: 3, signed: true }); // "0xffffc4"
yield* Hex.toBigInt("0xffffc4", { signed: true }); // -60n
```
