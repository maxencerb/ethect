---
"@ethect/walletconnect": patch
---

A wallet that is closed right after the user said yes to an app finishes that at its next start, for as long as the code is good. It used to ask the user again, and to list two sessions for one yes.

When the code ran out meanwhile, the session is ended and the app is told: it may never have had it. It used to stay in the list for seven days. An app that did have it, and whose wallet was closed in that very moment, connects again.
