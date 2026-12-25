---
"@ethect/core": minor
---

**New: `Siwe.signIn(fields, { timeout: "2 minutes" })`, the time a person has to sign.** When it is over, `signIn` fails with one failure: a `Signer.Error`, reason `TimedOut`. A phone over WalletConnect is told of the limit, and drops the question nobody waits for any more.

```ts
Siwe.signIn(fields, { timeout: "2 minutes" }).pipe(
  Effect.catchReason("SignerError", "TimedOut", () => Effect.succeed("Nobody signed")),
);
```

A `timeout` that is no duration, such as `"120"` from a configuration, asks nobody. It fails with a `Siwe.Malformed` whose `field` is the new `"timeout"`.
