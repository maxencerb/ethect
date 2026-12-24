---
"@ethect/core": minor
---

`Connection.remembered()`, in place of `Connection.layer()`, is the connection of a page that finds its wallet again at the next visit, whether a server renders the page or not. It starts from a cookie, keeps the cookie in step with the wallet, and reconnects once.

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

It takes `reconnectTimeout`, and the options of `Connection.toCookie`. It also keeps a wallet that did not answer at one visit, because it was late or locked: that one is asked again at the next, unless the user calls `Connection.disconnect`. The parts are still there, for another store.

- **A user who approves on their phone after the page was closed is connected at the next visit.** What is stored has the wallet that was being asked, as `asked`, and `Connection.reconnect` asks it first, without a prompt.
- **`Connection.cancel`** gives up the wallet that is being asked: its popup or its code goes, and the state is the one before.
- **A `connecting` state has `replaces`**, the connection the wallet takes the place of: the account to go on showing.
- **`toCookie` takes `partitioned: true`**, for a page in a frame of another site, where a browser drops any other cookie. `Connection.remembered` writes such a cookie by itself when the page needs it. The options have a type, `Connection.CookieOptions`.

`Tx.wait` on a batch no longer fails while the user is asked to connect another wallet: the one that took the batch is still asked.

Breaking changes:

- **Connecting a wallet ends the connection of the one before**, with its own `disconnect`. An extension has none, and keeps its permission. A session with a phone is over: going back to it takes a new code.
- **`Connection.toJson` and `toCookie` write what is under a prompt.** A `connecting` state was stored as `disconnected`. It is now the connection it `replaces`, if there is one, with the wallet as `asked`.
- **The service `Connection.Connection` has two more members**, `cancel` and `openSession`, for whoever provides it by hand. `openSession` is the wallet that is still connected while the user connects another one.
- **A signature waits for a `reconnect` that runs, whatever the state is.** It did while the state was `reconnecting`, and failed while the wallet around the page was asked.
