---
"@ethect/walletconnect": patch
---

**An approval that a page read just before it was closed is no longer lost.** A wallet says two things when its person approves: that they did, then the accounts. The relay gives each one once. A phone that closed the page between the two left the next page with a new code to show, and the wallet with a session that no app answered. The page now writes the first one to the store before the relay forgets it, and the next page goes on from there.
