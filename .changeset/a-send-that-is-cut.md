---
"@ethect/core": patch
---

A send of a smart account that is interrupted, as by `Effect.timeout`, no longer blocks the next ones. The bundler could have its operation while the signer had forgotten it: the next operation took the same nonce, was refused by the bundler, and its handle ended as `TxLost`.

- The next send goes beside the one that was cut, on another nonce.
- When the one that was cut deploys the account, the next send takes its nonce, and one of the two runs. When the bundler has the first already, the next one waits for it and goes after it.
- A warning in the log has the hash of the operation that was cut: it may still run.

An account that another program put on the chain is now recognized from what Rundler says of it. The send is signed again, once, as it was when a bundler said `AA10`.
