---
"@ethect/core": patch
---

A send of a smart account that is interrupted, as by `Effect.timeout`, no longer blocks the next ones. The bundler could have its operation while the signer had forgotten it: the next operation took the same nonce, was refused by the bundler, and its handle ended as `TxLost`.

- The next send goes beside the one that was cut, on another nonce.
- When the one that was cut deploys the account, the next send hands it over again and waits for it.
- A warning in the log has the hash of the operation that was cut: it may still run.
