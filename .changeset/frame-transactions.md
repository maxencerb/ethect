---
"@ethect/core": minor
---

Frame transactions (EIP-8141), experimental, in an entry point of their own: `@ethect/core/experimental`. A plain account sends several calls as one transaction, all or nothing. They run on the `hegota-devnet-1` test builds of geth, reth and ethrex, and on no mainnet. What this entry point exports can change in any release.

```ts
import { FrameSigner } from "@ethect/core/experimental";

const Me = FrameSigner.privateKey(key, { expiresIn: "5 minutes" });

// One transaction. When the deposit fails, nothing is approved.
yield* Tx.send([Erc20(USDC).approve(VAULT, amount), Erc4626(VAULT).deposit(amount, me)]).pipe(
  Effect.provide(Me),
);
```

- `FrameSigner` is a signer, in the place of `Signer.privateKey`. The program stays the same.
- `Frame`, `FrameTx` and `Prover` write such a transaction frame by frame, sign it, send it, and read what became of each frame.
- `Tx.Unsupported` has a new `reason`, `"creation"`: a signer that creates no contract was given a call without `to`. A `switch` over every reason needs one more case.

What changes for every signer:

- `Tx.send` sends a list one by one only when each call may still go alone: `Tx.Unsupported` `"atomic"`, `"upgradeRejected"` or `"gas"`. Before, it did so for any `Tx.Unsupported`, and the calls before the one at fault were sent and paid. Now the send fails and nothing is sent.
- When an answer of the node is lost and it then refuses the same bytes, `Tx.send` and `Tx.submit` go on with the hash. Before, they failed, and the transaction could be in a block all the same.
- `Tx.Dropped` of a batch has a `handle`, `{ kind, id }`. Its message was "The wallet gave up on the batch". It now names what was submitted: "What was submitted (eip8141 0x…) will not be mined: something else took its nonce, or its time is over".
