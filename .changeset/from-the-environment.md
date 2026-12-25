---
"@ethect/core": minor
---

**`Signer.privateKeyFromEnv`, `Transport.httpFromEnv` and `Transport.webSocketFromEnv` read a key and a URL from the environment**, through Effect's `Config`. So does `SignOnly.privateKeyFromEnv`, for a key that signs and sends nothing.

```ts
// before
const Script = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("RPC_URL");
    const key = yield* Config.Redacted("PRIVATE_KEY");
    return Layer.merge(Signer.privateKey(key), Transport.layer(mainnet.pipe(Transport.http(url))));
  }),
);

// after
const Script = Layer.merge(
  Signer.privateKeyFromEnv("PRIVATE_KEY"),
  Transport.layer(mainnet.pipe(Transport.httpFromEnv("RPC_URL"))),
);
```

- A variable that is not set, or is wrong, is named in the failure, and its value never is.
- A key fails with `Signer.Error`, whose new reason `MissingKey` has the name of the variable. A URL fails with `Transport.UnknownChain`.
- `Transport.layer` finds a wrong variable as it is built, and `Transport.chains` where the chain is first used.

What breaks: a `switch` on every reason of `Signer.Error` has one more, `MissingKey`.
