---
"@ethect/core": patch
---

**A page in a Safe waits one minute, and not ten, for an id that Safe{Wallet} never answered about.** It is most often the id of a prompt that went with the page: the owner loaded it again before they answered. `Tx.wait` of it, and `Tx.sendOnce` after the reload, end after about three minutes, where they took half an hour. The failure says to look in the queue of the Safe, and the key of `Tx.sendOnce` stays. An id that Safe{Wallet} gave this page, or answered about once, keeps its ten minutes through an outage.
