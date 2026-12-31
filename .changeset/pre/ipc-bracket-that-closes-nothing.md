---
"@ethect/core": patch
---

`Transport.ipc` starts over on a new connection when the node sends a bracket that closes nothing, as it does after any text that is not JSON. It used to stay connected, and read no answer from then on. An answer that comes in many pieces is put together once: 20 MB in pieces of 8 kB take a tenth of a second, where they took three.
