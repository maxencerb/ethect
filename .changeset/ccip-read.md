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

- It is never on by default: the contract chooses the server, which learns the address of the contract, the data it asks with and the IP address of the program. `hosts` names the only servers to ask. Without it, a server is asked over `https`, by a domain name.
- No cookie goes with a request, and no redirect is followed. At most four lookups are followed, and only the contract that asked is called back. A lookup makes 256 requests, reads 10 MiB and takes 30 seconds at most, all its servers together. A layer has sixteen requests on their way at once.
- A server that gives no answer is a `TransportError` whose message names it. A contract that asks for what it may not fails the read with its own revert.
- In a `Call.all`, a lookup with no answer fails its own call, and the others have their values. `Revert.Unknown` has an optional `cause`, the error that says why, and its `message` ends with it.

**Changes for ENS.** The names of `Ens` are read through the same code.

- `Ens.layer({ hosts })` names the only servers asked, for a name kept outside the chain and for the metadata of an NFT avatar.
- A gateway that answers with a redirect gave no answer. It was followed, to any address. The metadata of an avatar still follows one, unless `hosts` is given. A client made to follow none is no longer needed:

```ts
// before
const Client = FetchHttpClient.layer.pipe(
  Layer.provide(Layer.succeed(FetchHttpClient.RequestInit)({ redirect: "error" })),
);
const Names = Ens.layer().pipe(Layer.provide(Transport.layer(mainnet)), Layer.provide(Client));

// after
const Names = Ens.layer().pipe(
  Layer.provide(Transport.layer(mainnet)),
  Layer.provide(FetchHttpClient.layer),
);
```

- A cookie is no longer sent to a gateway on the origin of the page, and a gateway at an IP address, or under a name with no dot, is asked only when `hosts` names it.
- `Ens.address(name, { chainId })` takes an address answered bare in twenty bytes or in one word, and no longer in any other length.
- The message of an `EnsError` for a batch that does not decode says who asked:
  - before: `The resolver asked for a batch of lookups that does not decode`
  - after: `The contract asked for a batch of lookups that does not decode`
- The message for a gateway that cannot be reached says that it may have redirected:
  - before: `…gave no answer: it cannot be reached`
  - after: `…gave no answer: it cannot be reached, or it answered with a redirect`
