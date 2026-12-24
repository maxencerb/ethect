---
"@ethect/core": minor
---

pr: #137

Gasless transactions and passkeys. A smart account (ERC-4337) can be the signer of a program, and you can pay for its gas. The program does not change.

```ts
const Account = SmartAccount.sponsored(SmartAccount.coinbasePasskey(passkey)).pipe(
  Layer.provide([Passkey.browser, Paymaster.layer(service), Bundler.layer(service)]),
);
```

See [Smart accounts](https://ethect.dev/guides/smart-accounts/) and [No ETH](https://ethect.dev/guides/no-eth/).
