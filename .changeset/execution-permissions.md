---
"@ethect/core": minor
---

The permissions of ERC-7715 as the draft has them today: `Wallet.requestExecutionPermissions`, `Wallet.getGrantedExecutionPermissions`, `Wallet.getSupportedExecutionPermissions` and `Wallet.revokeExecutionPermission`, with the types of `ExecutionPermission`. `Wallet.grantPermissions`, the first form of the draft, stays.

```ts
const [granted] = yield* Wallet.requestExecutionPermissions([
  { chainId: 8453, to: session, permission, rules: [{ type: "expiry", data: { timestamp } }] },
]);
```

A method defined with `Method.makeByName` may take one list of any length: it is one argument of the call.
