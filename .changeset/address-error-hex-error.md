---
"@ethect/core": minor
---

**Breaking: the errors of `Address` and of `Hex` are named as every other.** `Address.InvalidAddressError` is `Address.Error`, and `Hex.InvalidHexError` is `Hex.Error`, beside `Amount.Error` and `Signer.Error`. Their tags are `"AddressError"` and `"HexError"`.

```ts
// before
Address.make(typed).pipe(Effect.catchTag("InvalidAddressError", show));
// after
Address.make(typed).pipe(Effect.catchTag("AddressError", show));
```

`Hex.Error` has a `reason`: `Characters`, `Length`, `NotText` or `OutOfRange`.
