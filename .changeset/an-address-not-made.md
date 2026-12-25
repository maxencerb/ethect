---
"@ethect/core": patch
---

A checksummed address written where an `Address` is wanted is refused with what to do about it:

```
before  Invalid params for eth_sendTransaction: Expected a 0x-prefixed 20-byte hex address
after   Invalid params for eth_sendTransaction: Expected an address of 0x and 40 hex digits, in lowercase as Address.make gives it
```
