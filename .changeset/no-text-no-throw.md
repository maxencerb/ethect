---
"@ethect/core": patch
---

`Amount.parse`, `Hex.toBytes`, `Hex.toUtf8`, `Hash.make`, `Hash.keccak256Hex` and `Abi.decode` fail with their own error for what is no text, such as a number out of a JSON body. They threw a `TypeError`. So did `Address.fromCreate` and `Transaction.serialize`, on a number that is an object with no text. `Amount.format` gives `"NaN"` for units that are no `bigint`.
