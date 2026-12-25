---
"@ethect/core": minor
---

**The type of a custom error shows what it holds.** The hover of a read that may fail with `error TooMuch(uint256 asked, uint256 left)` says `Err.Instance<"TooMuch", { readonly asked: bigint; readonly left: bigint }>`, where it had the ABI types of the fields.

`Err.Class` and `Err.Instance` take these values as their second type argument. A program that writes one of them by hand changes `{ asked: typeof Abi.uint256 }` to `{ readonly asked: bigint }`.
