---
"@ethect/core": patch
---

A read that never ends holds nobody back for more than five seconds, in two more cases: when the date of the machine was set back meanwhile, and when two transports of one chain ask for the same thing at once. Before, the same read waited for the first one for ever, or for as long as the date was set back.
