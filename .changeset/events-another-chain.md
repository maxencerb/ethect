---
"@ethect/core": patch
---

`Ev.pages` and `Ev.watch` find out at once that a node started again as another chain, such as an anvil that was restarted.

- `Ev.pages` waited 60 seconds. With the last page alone in `after`, it took the new chain for a reorg, and the store held the events of both. It now starts again from `fromBlock` when that is right, and fails when it cannot know.
- `Ev.watch` gives every event of the chain of before again with `log.removed`, then the new ones. When it does not remember them all, it fails.
- So it does when the node says nothing of it, as after `anvil_reset`, where the socket stays open: the next event of the new chain shows it. It kept the old events before, and a running total stayed wrong.
- A reorg that replaced every page that is remembered no longer stops an indexer that runs: the pages start again after the first block.

The first page of a past that is read costs one more request, for its first block.
