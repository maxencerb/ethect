---
"@ethect/core": minor
---

`Ev.watch`, `Ev.pages` and `Block.watch` go on after a node that was away: nothing is missed, and nothing comes twice.

```ts
Ev.watch(Deposit, { address: vault, retry: Schedule.spaced("5 seconds") });

Block.watch.pipe(Stream.provideService(Block.Retry, Schedule.spaced("5 seconds")));
```

The stream asks again when the schedule says, then goes on after the last event, page or block it gave. `Stream.retry` around a watch started it over, and missed what happened meanwhile. A failure that no pause changes still ends the stream: `Ev.Replaced`, a method the node does not have, a refused key, another chain. By default nothing changes: a failure ends the stream.
