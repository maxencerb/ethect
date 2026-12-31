---
"@ethect/core": patch
---

The URL of a gateway, or of an NFT's metadata, that holds a user or a password is not asked. `fetch` refuses such a URL. Effect's client over `node:http` sent them to the server, in an `Authorization` header that the contract chose.
