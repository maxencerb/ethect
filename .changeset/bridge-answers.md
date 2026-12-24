---
"@ethect/core": minor
---

A page of a bridge can say more, and needs less code of its own.

- `Withdrawal.prove` fails with `Withdrawal.Undone` when the L2 took the withdrawal back in a reorganization: a claim is true of a later block, and is without it. It was a `Withdrawal.NoGame`, whose advice is to wait. `Withdrawal.status` reads Ethereum alone, and still says `ReadyToProve` then.
