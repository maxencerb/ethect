---
"@ethect/core": minor
---

`TestEns` of `@ethect/core/testing` gives the ENS names of a test, with no node. See [`TestEns`](https://ethect.dev/reference/testing/test-ens/).

**Breaking:** `Ens.Ens` is opaque, and a program no longer writes one by hand. An application that looks a name up is about 3 kB smaller.

```ts
// before
const Names = Layer.succeed(Ens.Ens)({
  address: (name) => Effect.succeed(name === "alice.eth" ? Option.some(ALICE) : Option.none()),
  name: () => Effect.succeedNone,
  text: () => Effect.succeedNone,
  avatar: () => Effect.succeedNone,
  resolver: () => Effect.succeedNone,
  canWrite: () => Effect.succeed(false),
});
// after
const Names = TestEns.layer({ "alice.eth": { address: ALICE } });
```

Another naming system is a contract that answers as the Universal Resolver does: `Ens.layer({ resolver })`.
