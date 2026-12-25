---
"@ethect/core": minor
---

**`Ens.lookup` reads what a person typed, a name or an address, in one call.** It gives the address and a name that points to it, and one lookup is made.

```ts
// before
const recipient = (typed: string) =>
  Effect.matchEffect(Address.make(typed), {
    onSuccess: (address) => Effect.succeed(Option.some(address)),
    onFailure: () => Ens.address(typed),
  });

// after
Ens.lookup(typed); // Option.some({ address: "0xd8da…6045", name: "vitalik.eth" })
```

- A mistyped address, a name that does not normalise and a word with no dot fail with an `Ens.Error` `InvalidName`, whose message is for the person who typed it. Nothing is sent.
- `Ens.lookup(typed, { chainId: 8453 })` gives the address, or the name, on Base.
