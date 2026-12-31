---
"@ethect/core": patch
---

`UserOperation.sign` signs the operations of its account alone. It refuses one with another `sender`, and one that delegates the account of a key to another contract than the one the account runs: `Signer.Error`, reason `Unauthorized`. It matters for an operation that comes from elsewhere, such as a server. See [`sign`](https://ethect.dev/reference/erc4337/user-operation/prepare/#sign).
