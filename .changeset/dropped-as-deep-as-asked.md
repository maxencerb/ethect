---
"@ethect/core": patch
---

When another program uses the nonce of your smart account first, `Tx.wait` says that your operation was dropped once the transaction that took its nonce is as deep as `confirmations`. Before, it said so at the first look. A reorg could then still put your operation in a block, after you were told to send the calls again: they could be paid twice.

- `TxDropped` has that transaction in `replacedBy`, for a smart account and for a Safe.
- It comes 15 seconds later than before, or more with `confirmations`. See [how a batch is waited for](https://ethect.dev/reference/tx/wait/#a-batch).
- A signer of your own can name the transaction too: `{ _tag: "dropped", replacedBy }`. See [where a handle stands](https://ethect.dev/reference/signer/#where-a-handle-stands).
