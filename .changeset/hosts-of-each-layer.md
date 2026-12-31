---
"@ethect/core": minor
---

**Breaking:** the lookups of names are followed by `Ens.layer` alone, with its own `hosts`, also over a `Call.ccipRead`. That one followed them first, with the `hosts` it has: the ones of `Ens.layer` were not looked at, and a server that did not answer was a `TransportError` in the place of an `EnsError`. Of two `Call.ccipRead`, one over the other, the one above follows the lookups.

A program whose names were held to the `hosts` of a `Call.ccipRead` names them on `Ens.layer`:

```ts
const reads = Call.ccipRead({ hosts: ["prices.example.com"] });
// before: names were read from prices.example.com alone
Ens.layer().pipe(Layer.provide(reads));
// after: without `hosts`, a name can be kept on any server
Ens.layer({ hosts: ["prices.example.com"] }).pipe(Layer.provide(reads));
```

A `Call.Request` has a field `follow`, `false` when who asks follows the lookups itself. A reader of your own over another hands it on.
