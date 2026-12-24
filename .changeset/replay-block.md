---
"@ethect/core": minor
---

The reason of a transaction that reverted is given when it is sure, and said to be likely when it is not.

A receipt says that a transaction reverted, and not why, so it is run again. It was run once, on the state of the block before: a transaction that came before it in its block could change which error it gives, and a wrong reason was stated as a fact. It is now run on the state before its block and on the state after it. When both revert alike, that is the reason. When they do not, the reason is `Tx.Unexplained`, and `likely` is what it most likely reverted with:

```ts
Tx.send(Vault(vault).deposit(amount, me)).pipe(
  Effect.catchReason("TxReverted", "TxUnexplained", ({ likely }) =>
    Effect.succeed(
      likely?._tag === "ERC20InsufficientBalance"
        ? "It failed. You may not have enough of the token"
        : "It failed. Try again",
    ),
  ),
);
```

`replay` is `"inconclusive"` when the two did not do the same, when both passed, or when the receipt disproves them: what runs out of gas uses all of it, and what reverts leaves some. It is `"unanswered"` when the node could not run it both times. `Tx.wait`, `Tx.send` and `Tx.receipt` ask two requests more, and only after a revert: `eth_getBlockByHash` for the time of the block, and the second `eth_call`. All of it takes ten seconds at most, then the revert is said with what is known.

`Tx.simulate` takes `blockOverride`, as reads do, and follows `Call.blockOverride` piped around it:

```ts
Tx.simulate(swap, { from: me, blockOverride: { time: head.timestamp + 600n } }); // in ten minutes
```

- **Breaking.** The `reason` of a `Tx.Reverted` may be a `Tx.Unexplained`. A `Match.valueTags` over every reason needs a case for it, and so does a type written by hand:

```ts
// before
const reason: ExceededMaxDeposit | Revert.Revert = error.reason;
// after
const reason: ExceededMaxDeposit | Revert.Revert | Tx.Unexplained = error.reason;
```

- **Breaking.** The `cause` of a `Tx.Reverted` may be a `TransportError`: no node answered when the transaction was run again. It was always an `RpcError`.
- **Breaking.** `Call.blockOverride` piped around a program reaches its simulations. Before, they ran in the block of the node.
- A transaction that ran out of gas keeps a `Revert.Unknown` with no data, and `cause` is now what the node said of it: `out of gas`. So is a reason that a node gives in words, with no data.
- `TestWallet` and `TestSigner` mine an empty block after a batch that reverted, before the account gets its own code back: the batch reverts again when it is run after its block. On a chain mined by hand, the account keeps the code until you mine a block.
