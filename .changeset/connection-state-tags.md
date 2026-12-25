---
"@ethect/core": minor
---

**Breaking.** The state of a connection is told by `_tag`, in PascalCase, as every `reason` is: `state._tag === "Connected"` replaces `state.status === "connected"`, and so do `"Connecting"`, `"Reconnecting"` and `"Disconnected"`. What a cookie or local storage holds is written as before: a wallet that a visitor connected before the upgrade is found again.

The compiler finds most of the places, and not these. Search your code for `status`:

- a state that is `any`, `unknown` or cast: `(state as any).status === "connected"` is never true;
- `"status" in state`;
- `Match.when({ status: "connected" })`.

A state that you stored with `JSON.stringify`, and not with `Connection.toJson`, starts as `Disconnected` once: its user connects again.

`Connection.State` is also a Schema now, for a state in data of your own.
