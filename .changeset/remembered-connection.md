---
"@ethect/core": minor
---

pr: #143

`Connection.remembered()` is the connection of a page that finds its wallet again at the next visit.

```ts
const App = Connection.remembered().pipe(Layer.provideMerge(Wallets.browser));
```

`Connection.cancel` gives up a wallet that is being asked. See [`Connection.remembered`](https://ethect.dev/reference/connection/remembered/).

**Breaking:**

- Connecting a wallet ends the connection of the one before, with its own `disconnect`. An extension has none, and keeps its permission.
- While a wallet is being asked, `Connection.toJson` and `toCookie` write the connection it `replaces`, and the wallet as `asked`. They wrote `disconnected`.
- A signature waits for any `reconnect` that runs. It failed when the state was not `reconnecting`.
- The service `Connection.Connection` has three more members. One you provide by hand needs `cancel`, `openSession` and `prompt`: at least `prompt: (_, asks) => asks`.
