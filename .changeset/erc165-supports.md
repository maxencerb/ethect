---
"@ethect/core": patch
---

`Erc165.supports(address, "0x80ac58cd")` says whether a contract supports an interface, asked as ERC-165 says to: a contract that answers yes to everything, reverts or burns its gas gets a `false`. See [its page](https://ethect.dev/reference/standards/erc165/).
