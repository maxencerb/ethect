---
"@ethect/core": patch
---

**A socket never says that a payment was not sent once it had opened.** An answer whose `id` was an
object broke the connection, and the calls in flight failed with `Unreachable`, `unsent: true`: a
program that pays again on that would have paid twice. They fail with `ConnectionLost` now, whatever
breaks. An `id` that is an object is ignored, over a socket and in an HTTP batch.
