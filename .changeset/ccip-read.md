---
"@ethect/core": minor
---

**CCIP read (EIP-3668) on any contract: `Call.ccipRead`.** A contract that keeps its data on a server names the server, and checks the answer. With this layer over the reader of the program, it is read as any other.

```ts
const Offchain = Call.ccipRead({ hosts: ["prices.example.com"] }).pipe(
  Layer.provideMerge(Transport.layer(mainnet)),
  Layer.provide(FetchHttpClient.layer),
);

const price = yield* Prices(address).priceOf(id).pipe(Effect.provide(Offchain));
```

- It is never on by default: the contract chooses the server, which learns the address of the contract, the data it asks with and the IP address of the program. `hosts` names the only servers to ask.
- A server that gives no answer is a `TransportError` whose message names it. At most four lookups are followed, only the contract that asked is called back, and an answer is bounded in time and in size. A lookup takes 30 seconds at most, all its servers together. It holds for the names of `Ens` too.
- The names of `Ens` are read through the same code. `Call.ccipRead({ hosts })` under `Ens.layer` decides which gateways are asked for them.

**Changes for ENS.** The message of an `EnsError` for a batch that does not decode says who asked:

- before: `The resolver asked for a batch of lookups that does not decode`
- after: `The contract asked for a batch of lookups that does not decode`

**The documentation of the client that follows no redirect was wrong.** Built beside another `FetchHttpClient.layer`, as in any program with a transport, it was the same client and followed redirects. A server that resolves names someone else typed has to change it:

```ts
// before
const Client = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit)({ redirect: "error" })),
);

// after
const Client = Layer.fresh(FetchHttpClient.layer).pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit)({ redirect: "error" })),
);
```
