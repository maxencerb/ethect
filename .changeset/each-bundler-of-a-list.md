---
"@ethect/core": patch
---

`Tx.wait` no longer says that an operation is lost while the second of two bundlers has it. In a `Transport.fallback`, an operation goes to the second bundler when the first one is down, and the first one, once back, knows nothing of it. Its "unknown" was taken for the answer of both, and a program that then sent the calls again paid twice.

Once an operation has been unknown for a minute, each bundler of the list is asked for it, and the wait goes on while one of them has it. When none has it and one gave no answer, the wait fails after a minute with a `SignerError` that says why: wait again. Each one has three seconds to answer. One that refuses who asks, with HTTP 401, 402 or 403, gave no answer: a key that was turned off says nothing of the operation. Only a bundler that does not know the method is passed over.
