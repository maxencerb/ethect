---
"@ethect/walletconnect": patch
---

A wallet that is open in two tabs, and whose first tab is closed while it signs: the app is told that it may have been done as soon as the user answers the question in the second tab. It used to hear nothing until the wallet was opened again. An answer that is given up while it waits for the other tab also closes its question, if the time of that ran out meanwhile.
