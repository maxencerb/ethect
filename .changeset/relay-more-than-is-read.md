---
"@ethect/walletconnect": patch
---

**What a relay gives faster than it is read no longer piles up in memory.** Two million characters of a topic may wait to be read. What comes next is left with the relay, unanswered, and asked for again once the rest was read: nothing is lost, and the order stays. Other topics go on meanwhile. A frame of more than a million characters, which no relay gives, is left out, with a warning in the logs.
