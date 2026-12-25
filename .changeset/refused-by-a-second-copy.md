---
"@ethect/core": patch
---

A value that a contract refuses is refused with two copies of the package in one program too. When a contract, or an `Abi` type, came from a second copy, an address that is none was encoded as the zero address, so `Erc20(token).transfer("0xnope", 1n)` was a transfer to nobody. An amount that does not fit was a defect. Both are an `AbiError` now.
