---
"@ethect/core": patch
---

A send is no longer interrupted because its page was busy. While one send waits for another of the same account, it looks every 7 seconds whether that one was stopped, as a server stops the request of a visitor who left. When the thread was busy for more than a second at the wrong moment, a send that was only slow could be taken for a stopped one. It ended with an interruption, while its wallet could still send the payment.

This is for a key, a smart account and a Safe, and for `Tx.sendOnce` with any signer. `Tx.send` with a browser wallet never waits its turn, and was not affected.
