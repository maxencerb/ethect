---
"@ethect/core": patch
---

What a node pushes no longer fills the memory when nobody reads it. Up to 10,000 items of a subscription wait to be read. For a reader that is further behind, the subscription is taken again, and the log has a warning.

`Block.watch` and `Ev.watch` then read the node for what they missed, as after a lost connection. `Eth.subscribe` goes on with what the node pushes from there.
