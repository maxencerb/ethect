---
"@ethect/core": patch
---

`Connection.reconnect` called while a `Connection.connect` asks the user no longer leaves the state `reconnecting` for good. It returned at once and started nothing, so when the user refused, the remembered wallet was never confirmed. It now waits for the click to end, and confirms the remembered wallet if the click did not connect. With no wallet remembered, it returns the state at once, as before.
