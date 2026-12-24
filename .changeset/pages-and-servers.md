---
"@ethect/core": minor
---

`Transport.fromChains` gives a layer the node of one chain of `Transport.chains`. The names of ENS are on mainnet: an app that reads mainnet no longer needs a second node for them, and a lookup leaves with the reads made at the same time.

```ts
const App = Ens.layer().pipe(
  Layer.provide(Transport.fromChains(mainnet)),
  Layer.provideMerge(Transport.chains([mainnet.pipe(Transport.http(url)), base])),
);
```

`TestWallet` stands for more of what a page meets:

```ts
const [alice] = TestSigner.accounts; // the ten accounts of anvil, none of them undefined

const wallet = yield* TestWallet.make({
  accounts: [alice],
  permitted: false, // a first visit: no account until the user agrees
  approve: ({ method }) => Effect.sync(() => window.confirm(`${method}?`)), // the request waits
  memory, // what `wallet.memory` gave before the page was loaded again
});
yield* TestWallet.announce(wallet, { name: "Local wallet" }); // in the page's list, as an extension is
```

The guides show a page in React that takes over the server's HTML and asks nothing twice, which layers live as long as a server and which as long as a request, and a wallet for a page in development and for Playwright.

**Breaking.** `approve` of `TestWallet.make` answers with an `Effect`:

```ts
TestWallet.make({ accounts, approve: () => false }); // before
TestWallet.make({ accounts, approve: () => Effect.succeed(false) }); // after

TestWallet.make({ accounts, approve: ({ method }) => method === "personal_sign" }); // before
TestWallet.make({ accounts, approve: ({ method }) => Effect.succeed(method === "personal_sign") }); // after
```
