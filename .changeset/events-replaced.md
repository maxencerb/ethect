---
"@ethect/core": minor
---

`Ev.pages` and `Ev.watch` fail with `Ev.Replaced`, whose tag is `EvReplaced`, when the chain replaced every block they remember: it is another chain, or a very deep reorg.

It was a `TransportError` with the reason `MalformedResponse`. A program that asked again after every failure of the node then went on for ever, and its table stayed wrong. Catch the new one, empty the store, and start again:

```ts
index.pipe(
  Effect.tapErrorTag("EvReplaced", () => store.empty),
  Effect.retry(Schedule.spaced("10 seconds")),
);
```

What breaks: the error type of both streams, and of `Ev.Source`, has one more member. `Err.schema(Ev.Replaced)` is its Schema.
