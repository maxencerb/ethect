---
"@ethect/core": minor
---

A transaction that reverted is run again in its own block, to say why.

It was run on the state of the block before, with the time and the number of that block. A contract that looks at the time, as an auction or a deadline does, then answered something else, and the reason was wrong or missing. It is now run with the number, the time, the base fee, the recipient, the randomness and the gas limit of its own block, at the price it paid. `Tx.wait`, `Tx.send` and `Tx.receipt` ask one request more, `eth_getBlockByHash`, only after a revert.

When it does not revert again, the reason is `Tx.Unexplained`, which says what to do:

```ts
Tx.wait(hash).pipe(
  Effect.catchReason("TxReverted", "TxUnexplained", ({ replay }) =>
    // "passes": what came before it in the block changed the outcome
    // "unanswered": the node could not run it as in its block
    Effect.succeed(replay === "passes" ? "Someone came first" : "Nobody can say why"),
  ),
);
```

`Tx.simulate` takes `blockOverride`, as reads do, and follows `Call.blockOverride` piped around it:

```ts
Tx.simulate(swap, { from: me, blockOverride: { time: head.timestamp + 600n } }); // in ten minutes
```

- **Breaking.** The `reason` of a `Tx.Reverted` may be a `Tx.Unexplained`. It was a `Revert.Unknown` whose data is `0x`, which now means that the contract gave no reason. A `Match.valueTags` over every reason needs a case for it, and so does a type written by hand:

```ts
// before
const reason: ExceededMaxDeposit | Revert.Revert = error.reason;
// after
const reason: ExceededMaxDeposit | Revert.Revert | Tx.Unexplained = error.reason;
```

- **Breaking.** `Call.blockOverride` piped around a program reaches its simulations. Before, they ran in the block of the node.
- A transaction that used all its gas keeps a `Revert.Unknown` with no data, and `cause` is now what the node said of it: `out of gas`.
