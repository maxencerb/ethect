---
"@ethect/core": patch
---

A node that takes `eth_subscribe` and pushes nothing no longer stops a program for good. Some public nodes do so, for an hour or for ever, and so may a wallet. `Block.watch` and `Ev.watch` gave nothing, and `Tx.send` and `Tx.wait` with more than one confirmation never ended, with no failure.

- `Block.watch` asks a node that pushed no block for two block times, 16 s at the most, for its latest one. It then asks as it does over HTTP, until the node pushes again. A node that pushes on time is not asked, and an hour with no block costs 32 requests.
- `Ev.watch` asks a node that pushed no event for a minute whether it has one, then after twice as long each time, up to ten minutes. When it has one, `Ev.filter` takes over: what was missed is given, each event once, and the log has a warning.
- `Block.Interval` holds for a transport that pushes too: the node is asked once it pushed nothing for four of them.
