---
"@ethect/core": minor
---

**Below one, the `digits` of `Amount.format` count from the first digit that is not zero.** A small balance is shown, and `"0"` is said of zero alone.

| | Before | After |
| --- | --- | --- |
| `Amount.format(12_345n, 6, { digits: 2 })` | `"0.01"` | `"0.012"` |
| `Amount.format(99n, 6, { digits: 2 })` | `"0"` | `"0.000099"` |

From one up nothing changes, and `digits: 0` still keeps the whole part alone.
