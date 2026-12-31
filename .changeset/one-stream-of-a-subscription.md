---
"@ethect/core": minor
---

**Breaking:** the service `Transport.Subscriptions` has one member, `opened`. A transport that you write by hand gave its items twice, in `subscribe` and in `opened`. When the two did not agree, `Eth.subscribe` was silent and `Block.watch` was not, or the other way round.

```ts
// before
const Heads = Layer.succeed(Transport.Subscriptions)({
  subscribe: () => heads,
  opened: () => Stream.make({ id: "polled", items: heads }),
});

// after
const Heads = Layer.succeed(Transport.Subscriptions)({
  opened: () => Stream.make({ id: "polled", items: heads }),
});
```

- What reads `subscribe(params)` reads `opened(params).pipe(Stream.switchMap(({ items }) => items))`.
- `Eth.subscribe`, `Block.watch`, `Ev.watch`, `Transport.subscriptionsOver` and `Transport.wrapSubscriptions` are used as before.
