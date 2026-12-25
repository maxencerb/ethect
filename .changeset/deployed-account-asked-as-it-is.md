---
"@ethect/core": minor
---

**Breaking:** `Signature.verify`, `verifyMessage` and `verifyTypedData` ask an account that is deployed as it is. A signature can hold a call that deploys its account (ERC-6492), and whoever sends the signature chooses that call. It was also run on an account that was there and said no, so a call that hands the account over made the answer `true` for a signature its owner never gave.

The call now runs only when there is no code at the address. What changes for you: a deployed account whose signature is good only after such a call is `false`, such as one whose owner is a contract that is not deployed yet. Send the call in a transaction first, then verify. Such a signature costs one more request, `eth_getCode`.
