---
"@ethect/walletconnect": patch
---

**Two first calls to a relay draw one identity.** Where there are no Web Locks, as in React Native and on a page over plain `http`, two calls that came together could each draw one, while the store kept the last. A session made under the other one heard nothing after a restart. The second call now waits for the first.
