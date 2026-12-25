---
"@ethect/walletconnect": minor
---

A `Wallet.Proposal` says what the app needs, what it would like, and what the session would have, before the user says yes. `chainIds` and `methods` are gone: they mixed the two.

```ts
// Before
proposal.chainIds;
proposal.methods;

// After
proposal.required.chainIds; // approve fails when the wallet lacks one
proposal.optional.chainIds; // the others
const session = yield* proposal.preview(offer); // accounts, methods, events, expiresAt
yield* proposal.approve(offer);
```
