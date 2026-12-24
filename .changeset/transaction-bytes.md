---
"@ethect/core": minor
---

`Transaction`, a new module for the bytes of a transaction: write them, read them back, and find who signed them. It is arithmetic, with no node and no service.

```ts
import { Transaction } from "@ethect/core";

const { transaction, signature } = yield* Transaction.parse(raw);
const from = yield* Transaction.sender(raw);
```

- `Transaction.parse` reads the bytes of any transaction of Ethereum: `legacy`, `eip2930`, `eip1559`, `eip4844` and `eip7702`, signed or not. What it gives, `Transaction.serialize` writes back to the same bytes.
- `Transaction.serialize` writes the same five types, with a signature or without.
- `Transaction.digest` is what an account signs. `Transaction.hash` is what a signed transaction is known by.
- `Transaction.sender` gives the account that signed.
- Each is an `Effect` that fails with `Transaction.Error`, and has a `Result` twin: `parseResult`, `serializeResult`, `digestResult`, `hashResult`, `senderResult`. `Transaction.Error` has a `reason`: `"UnsupportedType"`, `"InvalidField"` or `"InvalidBytes"`.

What a wallet signed with `Signer.signTransaction` is read strictly: bytes that are not the one encoding of a transaction are refused.
