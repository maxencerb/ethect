---
"@ethect/core": minor
---

A page of a bridge can say more, and needs less code of its own.

- `Withdrawal.prove` fails with `Withdrawal.Undone` when the L2 took the withdrawal back in a reorganization: a claim is true of a later block, and is without it. It was a `Withdrawal.NoGame`, whose advice is to wait. `Withdrawal.status` reads Ethereum alone, and still says `ReadyToProve` then.
- `Withdrawal.Status` has `refused` on `ReadyToProve` and `WaitingToProve`: the proof that was made and fell with its claim. Such a status looked like the one before the first proof.
- Every `Withdrawal.Status` has `readAt`, the time of the block it was read in. `until` is on the same clock: the time between the two is what is left, whatever the clock of the device says.
