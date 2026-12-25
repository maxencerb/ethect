---
"@ethect/core": patch
---

**Breaking:** hex with half a byte, such as `0x123`, is refused where it is signed, sent or hashed, before a node or the user of a wallet is asked: the `raw` of a message, the `data` of a call, a `bytes` of typed data, and `Hash.keccak256Hex`. It was read as `0x0123`, so what was signed was not what was given. `Abi.encode` already refused it.

```ts
Signer.signMessage({ raw: "0x123" });  // signed 0x0123. Now fails: Expected two hex digits for each byte
Signer.signMessage({ raw: "0x0123" }); // the same bytes, said in full

Tx.send({ to, data: "0x123" });        // now fails with an AbiError, with a wallet as with a key
```
