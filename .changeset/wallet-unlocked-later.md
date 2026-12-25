---
"@ethect/core": minor
---

**A wallet that is unlocked connects by itself.** A user who opened a page with their extension locked had to unlock it, then click Connect. The wallet of the last visit is now connected once it says that it has an account, with no prompt, unless the user connected or disconnected a wallet meanwhile.

A wallet that is locked while the page is connected is not forgotten any more: an unlock or a reload finds it again. `Connection.disconnect` forgets it, in any tab. A page can go from `Disconnected` to `Connected` long after it opened: follow `Connection.changes`.
