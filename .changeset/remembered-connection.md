---
"@ethect/core": minor
---

`Connection.remembered()`, in place of `Connection.layer()`, is the connection of a page that finds its wallet again at the next visit. It starts from a cookie, keeps the cookie in step with the wallet, and reconnects once.

```ts
// before
const App = Connection.layer({ initial: Connection.fromCookie(document.cookie) }).pipe(
  Layer.provideMerge(Wallets.browser),
);
const runtime = ManagedRuntime.make(App);
runtime.runFork(
  Stream.runForEach(Connection.changes, (state) =>
    Effect.sync(() => {
      document.cookie = Connection.toCookie(state);
    }),
  ),
);
runtime.runFork(Connection.reconnect);

// after
const App = Connection.remembered().pipe(Layer.provideMerge(Wallets.browser));
const runtime = ManagedRuntime.make(App);
```

It takes `reconnectTimeout`, and the options of `Connection.toCookie`. The parts are still there, for a page that a server renders or for another store.
