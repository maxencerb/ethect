---
"@ethect/core": minor
---

**`AnvilNode.layer({ reuse: true })` gives each test a node as new, without starting one.** A node is kept when its test ends, and put back for the next one that asks for the same options.

```ts
// before: a node is started and stopped for each test
const Node = AnvilNode.layer().pipe(Layer.provide(NodeServices.layer));

// after
const Node = AnvilNode.layer({ reuse: true }).pipe(Layer.provide(NodeServices.layer));
```

- Transactions, balances, code, nonces, fees and the clock are put back. A node that was asked for something else, such as an impersonation or a block timer, is replaced. So is one that no longer answers, and one whose test was interrupted while a send had no answer.
- `AnvilNode.make` takes it too.
