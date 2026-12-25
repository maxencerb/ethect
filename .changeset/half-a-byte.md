---
"@ethect/core": patch
---

**Breaking:** hex with half a byte, such as `0x123`, is refused where it is signed or hashed: the `data` of a transaction, the `raw` of a message, a `bytes` of typed data, and `Hash.keccak256Hex`. It was read as `0x0123`, so a key signed something else than what it was given. `Abi.encode` already refused it.

```ts
Signer.signMessage({ raw: "0x123" });  // signed 0x0123. Now fails: Expected two hex digits for each byte
Signer.signMessage({ raw: "0x0123" }); // the same bytes, said in full
```
