---
"@ethect/core": minor
---

A send and the small reads cost less to run. Measured in the time the thread works, over a node that answers from memory: `Tx.submit` with a private key takes 330 µs in place of 351, and what `Eth.getBalance` adds to its transport is 0.9 µs in place of 1.0.

- The params of a request are written by the decoder that reads the answers, turned around. What is sent is the same, each hex digit is still checked, and params that are wrong fail with the same message.
- A signer that sets the fees reads the header of the last block, and leaves the hashes of its transactions unread. The request is the same.
