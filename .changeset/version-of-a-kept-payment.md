---
"@ethect/core": patch
---

What [`Tx.sendOnce`](https://ethect.dev/reference/tx/send-once/) keeps under a key says its version. After a deploy that is taken back, or with two versions of a page open, a payment written in a form that this version does not know is never signed again: the send fails with a `Tx.Lost`, and `Tx.forget` leaves the payment there. What earlier versions kept is read as before.
