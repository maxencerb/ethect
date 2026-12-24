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

Announced again, it is the same wallet: one id, as EIP-6963 asks.

The guides show the balances of the connected account in the first render of Next.js or TanStack Start, which layers live as long as a server and which as long as a request, and a wallet for a page in development and for Playwright.

**Breaking.** `approve` of `TestWallet.make` answers with an `Effect`:

```ts
TestWallet.make({ accounts, approve: () => false }); // before
TestWallet.make({ accounts, approve: () => Effect.succeed(false) }); // after

TestWallet.make({ accounts, approve: ({ method }) => method === "personal_sign" }); // before
TestWallet.make({ accounts, approve: ({ method }) => Effect.succeed(method === "personal_sign") }); // after
```

**Breaking.** `eth_requestAccounts` asks nobody when the page may read the accounts already, as in a real wallet. A test of a refused connection starts from a first visit:

```ts
TestWallet.make({ accounts, approve: () => false }); // before
TestWallet.make({ accounts, approve: () => Effect.succeed(false), permitted: false }); // after
```

**Breaking.** `TestWallet` refuses with 4200 what `anvil` would sign or send with no prompt: `eth_sign`, `eth_signTransaction`, `eth_signTypedData`, `eth_signTypedData_v3`, `eth_sendTransactionSync` and `eth_sendUnsignedTransaction`. Send them to the node itself:

```ts
yield* Eth.sendTransactionSync(transaction).pipe(Effect.provide(Eip1193.layer(wallet.provider))); // before
yield* Eth.sendTransactionSync(transaction); // after: on the transport of the test
```

**Breaking.** The requests of a `TestWallet` end with its scope, and run on the clock of whoever makes it. One that waits for its user when the scope closes, or when the wallet disconnects, is refused with 4900. A test with an `approve` that sleeps moves its `TestClock`, or runs with `it.live`:

```ts
const slow = { accounts, approve: () => Effect.as(Effect.sleep("1 second"), true) };
// before: the second passed on the clock of the machine
// after, in `it.effect`: the second passes with the clock of the test
yield* TestClock.adjust("1 second");
```

**Breaking.** Inside a transport that cannot push, `Block.watch` and the streams of events no longer follow the node of the transport around it. They followed the blocks of another chain:

```ts
Block.watch.pipe(Stream.provide(Transport.layer(base)), Stream.provide(mainnetOverWebSocket));
// before: the blocks of mainnet
// after: the blocks of Base, polled
```
