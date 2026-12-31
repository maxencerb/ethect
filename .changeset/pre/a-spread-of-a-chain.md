---
"@ethect/core": patch
---

A spread of a chain is a chain: `{ ...base, name: "Mine" }.pipe(Transport.http(url))` works, where it compiled and then failed with "pipe is not a function". `pipe` is a field of the chain now, so `structuredClone(base)` and `worker.postMessage(base)` throw. They gave a chain with no `pipe` and a block time read as 0: send the id of the chain instead.
