---
"@ethect/core": minor
---

**A withdrawal is found again by its sender, and is followed on the day its chain changes its dispute games.**

**What breaks**

| Before | Now |
| --- | --- |
| `Fee.estimate(call)` ran from the zero address | It runs from the signer, and needs one. Or `Fee.estimate(call, { from: me })` |
| Failures of `Deposit.wait` | `Tx.Lost` and `Tx.Unsupported` too |

**New**

- **[`Withdrawal.MessagePassed`](https://ethect.dev/reference/op-stack/withdrawal/)** is the event of each withdrawal that is started, for a person who lost the hash of theirs:

  ```ts
  const found = yield* Ev.logs(Withdrawal.MessagePassed, { args: { sender }, fromBlock });
  yield* Withdrawal.of(base, { logs: found.map(({ log }) => log) });
  ```

- **[`Deposit.of(base, { logs })`](https://ethect.dev/reference/op-stack/deposit/)** takes logs, so nobody guesses which receipt of an approval and a deposit holds the deposit. A receipt is still one.
- **`timeout` of [`Deposit.wait`](https://ethect.dev/reference/op-stack/deposit/)** ends it with `Tx.Lost`, reason `TimedOut`.

**Repaired**

- `Withdrawal.status` could say `ReadyToProve` of a withdrawal that was just proved, when a node was behind. A second proof was paid, and the wait started over.
- `Withdrawal.status`, `changes` and `delays` failed when a chain moved to another kind of dispute game: the factory went through 29,000 games on Base.
- `Deposit.retry` of a deposit with a lot of gas asked for more than an L2 takes, and was refused.
- `Withdrawal.status` asks the node 2 requests for a withdrawal that can be finalised, from 4, and `Fee.estimate` waits for 3 round trips, from 4.
