---
"@ethect/core": patch
---

An answer that a method cannot read is kept by its `CodecError` without the URL of the node and without the headers of the request, when the node repeats them in it. This holds for `Transport.http`, `Transport.webSocket` and what is made of them, for what a node pushes, and for a bundler and a paymaster. Any other answer is kept as it was received.
