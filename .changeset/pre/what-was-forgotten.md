---
"@ethect/core": patch
---

After `Call.forget`, an answer from before it is taken no more, wherever it comes from. It came back as if it were new from:

- a store that cannot delete, or that failed to;
- a store that another tab or server wrote a moment after, with an answer it had asked for before;
- `Call.hydrate`, when a server sent again what its memory still held, as at the next page after an approval.

The node is asked instead. This holds for the last 1,000 calls forgotten.
