---
"@ethect/core": patch
---

`SmartAccount.nested(signer, domain)` signs messages and typed data for one smart account alone (ERC-7739, a draft), as the accounts made with Solady ask for. `SmartAccount.hashNestedMessage` and `SmartAccount.hashNestedTypedData` give the two hashes. See [the page](https://ethect.dev/reference/erc4337/smart-account/nested/).
