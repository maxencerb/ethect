---
"@ethect/core": minor
---

`Transaction`, a new module for the bytes of a transaction: write them, read them back, and find who signed them. It is arithmetic, with no node and no service.

```ts
import { Transaction } from "@ethect/core";

const { transaction, signature } = yield* Transaction.parse(raw);
const from = yield* Transaction.sender(raw);
```

- `Transaction.parse` reads the bytes of any transaction of a block: `legacy`, `eip2930`, `eip1559`, `eip4844` and `eip7702`, signed or not. What it gives, `Transaction.serialize` writes back to the same bytes.
- `Transaction.serialize` writes the same five types, with a signature or without.
- `Transaction.digest` is what an account signs. `Transaction.hash` is what a signed transaction is known by.
- `Transaction.sender` gives the account that signed. It also fails with `Signature.Error`, when no key gives the signature or no chain takes it.
- Each is an `Effect` that fails with `Transaction.Error`, and has a `Result` twin: `parseResult`, `serializeResult`, `digestResult`, `hashResult`, `senderResult`. `Transaction.Error` has a `reason`: `"UnsupportedType"`, `"InvalidField"` or `"InvalidBytes"`.

**Fix: a block is read whatever its authorizations claim.** A chain mines a transaction of type `eip7702` whatever its authorizations hold, and passes over those that are not valid. One for chain 2^255 made `Eth.getBlockByNumber` with its transactions, and `Eth.getTransactionByHash`, fail to decode.

**Breaking: the `chainId` and the `nonce` of an `Authorization` are `bigint`**, in what a node answers and in the `authorizationList` of a request. They were `number`.

```ts
// before: valid on every chain
authorization.chainId === 0;
// after
authorization.chainId === 0n;
```

**Fixes to signing and sending:**

- `fields` takes the names of `Tx.Fields`, and nothing else. A whole transaction given there, such as one a node answered, replaced the `to` and the `value` of the call that was sent.
- Every signer refuses fields that hold blobs or authorizations with `Tx.Unsupported` and the reason `"signing"`, before anything is asked. A type this signer does not know is refused by its own name.
- What a wallet signed with `Signer.signTransaction` is read strictly. Bytes that are not the one encoding of a transaction are refused, and so is a transaction that has no signature.

**Fix:** the message of an error about hex or an address shows the first hundred characters of what it was given. It held all of it, megabytes of calldata included. `value` still does.
