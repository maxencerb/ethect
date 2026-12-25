---
"@ethect/walletconnect": patch
---

**A wallet that is open in two tabs loses no payment.** Two apps asked for the same payment, and the user said yes in each tab within a few hundred milliseconds: both tabs took the same nonce, one payment was made, and both apps were told its hash. The tabs now send one after the other, for each account and chain. A payment whose app stopped waiting meanwhile is not sent.
