---
"@ethect/core": minor
---

**`AnvilNode.http()` and `AnvilNode.webSocket()` are the transports of the node of a test.**

```ts
// before
const Http = Layer.unwrap(
  Effect.map(AnvilNode.AnvilNode, (node) =>
    Transport.layer(anvil.pipe(Transport.http(node.httpUrl))),
  ),
);

// after
const Http = AnvilNode.http();
```

- `AnvilNode.http(base)` is for a node started with the id of Base, or a fork of it. What is read there is never kept for the next test, nor shared with the public chain.
