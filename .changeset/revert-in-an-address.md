---
"@ethect/core": patch
---

The address of an app that has the word "revert" in it, such as `https://revert.finance`, no longer makes a revert of an error that names it: `RpcError.reason` was `ExecutionReverted`. An error that says "reverts" or "TransactionReverted" is one now.
