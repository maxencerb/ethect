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
