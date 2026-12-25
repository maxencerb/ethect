---
"@ethect/core": minor
---

**Breaking.** The state of a connection is told by `_tag`, in PascalCase, as every `reason` is: `state._tag === "Connected"` replaces `state.status === "connected"`, and so do `"Connecting"`, `"Reconnecting"` and `"Disconnected"`. What a cookie or local storage holds is written as before: a wallet that a visitor connected before the upgrade is found again.

`Connection.State` is also a Schema now, for a state in data of your own.
