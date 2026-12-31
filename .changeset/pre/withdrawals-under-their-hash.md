---
"@ethect/core": patch
---

`Withdrawal.of` fails with a `TransportError` when a node says a withdrawal under a hash that is not the one of its message. Its status was that of another withdrawal, and its JSON did not read back.
