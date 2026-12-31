---
"@ethect/core": patch
---

An answer that nests deeper than can be read, such as a trace of `Debug.traceTransaction` that a node made of thousands of calls inside each other, fails with a `CodecError`. It was a defect. A trace as deep as the EVM calls is read as before.
