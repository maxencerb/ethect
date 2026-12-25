---
"@ethect/core": patch
---

**The wallet of the last visit is connected when it is slow, too.** An extension can take more than two seconds to start in a browser that was just opened. The page was then `disconnected` until its user clicked. It still says `disconnected` after `reconnectTimeout`, and the wallet is connected once it answers, with no prompt, unless the user connected or disconnected a wallet meanwhile. The wallet around a page already did.
