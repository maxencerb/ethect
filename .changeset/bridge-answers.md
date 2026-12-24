---
"@ethect/core": minor
---

A page of a bridge can say more, and needs less code of its own.

- `Withdrawal.prove` fails with `Withdrawal.Undone` when the L2 took the withdrawal back in a reorganization: a claim is true of a later block, and is without it. It was a `Withdrawal.NoGame`, whose advice is to wait. `Withdrawal.status` reads Ethereum alone, and still says `ReadyToProve` then.
- `Withdrawal.Status` has `refused` on `ReadyToProve` and `WaitingToProve`: the proof that was made and fell with its claim. Such a status looked like the one before the first proof.
- Every `Withdrawal.Status` has `readAt`, the time of the block it was read in. `until` is on the same clock: the time between the two is what is left, whatever the clock of the device says.
- `Deposit.retry(undelivered)` gives the call that asks again for a token, or for ether sent over the bridge, that the L2 did not give, and the gas to send it with: `Tx.send(call, { fields })`. `Deposit.wait` succeeds once a retry worked. It failed for ever.
- A `Finalized` status has `undelivered` when the messenger of Ethereum did not hand over what a withdrawal carries: a token, or ether sent over the bridge. `Withdrawal.retry(undelivered)` gives the call that asks for it again, with 16,777,216 gas at most. For `Withdrawal.ether`, and for a message to the portal or to the messenger itself, the event `WithdrawalFinalized` is still the only thing that tells.
- `Tx.isOutcome` is true for `Deposit.Missing` and `Deposit.Undelivered` too: how a deposit ended is known, and asking again changes nothing. It narrows to what the failure can be.
- `Fee.estimate` gives what `Tx.estimate` gives, with the parts of an L2 beside: `fee`, `maxFee`, `fields`, `execution`, `l1` and `operator`. One call has one set of `fields`. It takes a list of calls, and answers for an account that cannot pay. The sum is `fee`, in `Fee.paid` as well: it was `total`, which is gone.
- `Deposit.transactions(chain, receipt)` gives the transactions of the L2 that a receipt creates in full, with the bytes their hash is of: `sourceHash`, `from`, `to`, `mint`, `value`, `gas`, `input` and `serialized`.
- `Deposit.describe(chain, receipt)` and `Withdrawal.describe(withdrawal)` say what a deposit or a withdrawal moves, a `Moved`: `Ether`, a `Token` with its address on both chains, or a `Message`. No node is asked, and a message that only looks like one of the bridge is a `Message`. The sender chose both addresses of a token: compare both before you show a name.
- `Withdrawal.delays(chain)` reads on Ethereum how long the withdrawals of a chain take after their proof, before one is started. What comes before the proof is not in it: Ethereum does not know the time of the block a claim is about.
