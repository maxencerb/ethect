---
"@ethect/core": minor
---

**Breaking:** `Hex.withCheck` and `Hex.Check` are gone. Remove them, and write nothing in their place: every digit of what a node sends is now read, as `"strict"` did.

```ts
// before
Eth.getTransactionReceipt(hash).pipe(Hex.withCheck("strict"));

// after
Eth.getTransactionReceipt(hash);
```

A hash, an address or bytes with a character that is no hex digit fails with a `CodecError`. They were let through unless a program asked.

A program that reads from a node is about 2 kB smaller, gzipped, and a large answer takes two to three times as long to decode: a block with 295 transactions 1.8 ms and not 0.6 ms, 5,000 logs 20 ms and not 9 ms. A read of a contract takes as long as before. See [What is checked](https://ethect.dev/rpc/guides/values/#what-is-checked).
