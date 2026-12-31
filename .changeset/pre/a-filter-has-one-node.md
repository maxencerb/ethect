---
"@ethect/core": patch
---

A filter is asked of the node that made it, over `Transport.fallback`, `Transport.weighted` and `Transport.routed`. `eth_getFilterChanges`, `eth_getFilterLogs` and `eth_uninstallFilter` went to whichever node had its turn. That one could have a filter of its own under the same id: `Ev.watch` then gave the events of a contract that you did not ask for.

- The id that `Eth.newFilter` gives over several nodes says which one made the filter. It is no longer the id of the node.
- When that node fails, the filter is gone: "filter not found", with the code `-32000`. `Ev.watch` makes another one at the next node and reads what was mined in between.
- `route` of `Transport.routed` is not called for these three methods, when the filter was made by one of its members.
