---
"@ethect/core": patch
---

An operation outside the range of blocks it is valid in (entry point 0.9, `AA27` and `AA37`) is refused with the reason `Expired`. It was told as a `Validation` that reverted, or as a `Paymaster` that does not pay. See [`UserOperation.reasonOf`](https://ethect.dev/reference/erc4337/user-operation/reason-of/#reasons).
