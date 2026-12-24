---
"@ethect/core": minor
---

**`Wallets.browser` lists no wallet twice.** `window.ethereum`, the wallet with the id `"injected"`, is listed only while no wallet has announced itself. Rabby, Rainbow and Ambire announce one object and leave another in `window.ethereum`: their users saw their wallet by its name, and once more as "Browser wallet".

```ts
// before, in a browser with Rabby
yield* Wallets.get; // [{ id: "io.rabby", … }, { id: "injected", name: "Browser wallet", … }]

// after
yield* Wallets.get; // [{ id: "io.rabby", … }]
```

**This breaks** a program that looks for `"injected"` in a browser where a wallet announces itself. Take the wallet by its own id, or add `window.ethereum` as a source:

```ts
// `ethereum` declared on `Window`: https://ethect.dev/guides/wallets/#getting-the-provider
const provider = typeof window === "undefined" ? undefined : window.ethereum;

const Sources = Wallets.all(
  Wallets.browser,
  Wallets.of(
    provider === undefined
      ? []
      : [{ id: "injected", name: "Browser wallet", provider: Effect.succeed(provider) }],
  ),
);
```

A person whose browser remembers a connection to `"injected"` beside such a wallet comes back disconnected, once `Connection.reconnect` has waited for it as long as for any wallet (`reconnectTimeout`, 2 seconds), and connects once more.
