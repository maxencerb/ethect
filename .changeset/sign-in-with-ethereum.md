---
"@ethect/core": minor
---

pr: #101

Sign in with Ethereum, at `@ethect/core/siwe`. The browser signs a message, and the server checks it, once.

```ts
const signed = yield* Siwe.signIn({ domain: location.host, uri: location.origin, chainId: 1, nonce });
const { address } = yield* Siwe.verify(signed, { domain: "app.example.com" }); // on the server
```

See [Sign in](https://ethect.dev/guides/sign-in/).

**Breaking:** each capability that `Wallet.connect` answers, of `@ethect/core/rpc`, is `unknown`. It was `Record<string, unknown>`, and a wallet can answer anything.

```ts
capabilities?.["signInWithEthereum"]?.["signature"]; // before
const answer = capabilities?.["signInWithEthereum"]; // after
if (Predicate.hasProperty(answer, "signature")) answer.signature;
```
