---
"@ethect/core": minor
"@ethect/walletconnect": minor
---

**New: `Eip1193.Deadline`, when the program that asks a wallet gives up.** Over WalletConnect it travels with the request, so the phone drops a request nobody waits for any more. A wallet made with `Eip1193.make` reads it with `yield* Eip1193.Deadline`.

```ts
Signer.signMessage("Confirm the order").pipe(
  Effect.provideService(Eip1193.Deadline, Date.now() + 60_000),
);
```
