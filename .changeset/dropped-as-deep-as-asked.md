---
"@ethect/core": patch
---

When another program uses the nonce of your smart account first, or deploys the account that your operation was to deploy, `Tx.wait` says that your operation was dropped once the transaction that did it is as deep as `confirmations`, with a block on top of its own. Before, it said so at the first look. A reorg could then still put your operation in a block, after you were told to send the calls again: they could be paid twice.

- `TxDropped` has that transaction in `replacedBy`, for a smart account and for a Safe. When somebody deployed the account with no operation there is none to name, and it comes once the account has been there for 10 blocks.
- It comes at least 15 seconds later than before, and later still with `confirmations`. See [how a batch is waited for](https://ethect.dev/reference/tx/wait/#a-batch).
- When the answer of the bundler was lost, and another program used the nonce meanwhile, `Tx.submit` gives the handle and leaves it to the wait. Before, it signed the calls again at once, and a reorg could have both of them run.
- When a reorg takes an operation out of its block and nobody sends it again, the next one you send runs. Before, it waited for a nonce that nobody would use. One that was already on its way behind it ends as `TxLost` after two minutes, also when the bundler keeps it.
- A signer of your own can name the transaction too: `{ _tag: "dropped", replacedBy }`. The wait asks it again, so it has to keep that answer. See [where a handle stands](https://ethect.dev/reference/signer/#where-a-handle-stands).
