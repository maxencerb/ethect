---
"@ethect/core": patch
---

The date of the machine no longer changes how long something took, when it is set while a program runs.

- A WebSocket that had worked for hours was taken for one that closed at once: calls failed for a moment, with a warning, where the next connection is made at once.
- `Transport.measured` wrote an hour too much in `duration`, or a negative time. So did `ms`, in the debug log of the requests of a wallet.
