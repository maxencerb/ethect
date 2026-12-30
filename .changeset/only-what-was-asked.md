---
"@ethect/core": patch
---

`Ev.watch`, `Ev.logs` and `Ev.pages` give the events you asked for, and no other, whatever the node sends. Before, a log of another contract or with other `args` was given as it came: a program that watches the payments of one token could take a transfer of another one for a payment.

Such a log is left out, and the stream goes on. When it comes from a filter, that filter is replaced and the blocks since are read, so none of your events is missed. See [what was not asked for](https://ethect.dev/reference/ev/watch/#what-was-not-asked-for).
