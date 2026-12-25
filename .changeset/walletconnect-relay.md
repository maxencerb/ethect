---
"@ethect/walletconnect": minor
---

**The state of the connection to the relay can be followed, and a relay of your own has a limit on all that a client can make it hold.**

**What breaks**

| Before | Now |
| --- | --- |
| `Relay.webSocket({ url, projectId })` | `Relay.webSocket(url, { projectId })` |
| A `Relay.Relay` service of your own | It needs `changes`, such as the one below |
| `RelayServer` took any number of clients | 10,000 sockets, 100 for one client, and 500,000 topics, unless `limits` says otherwise |
| `requestTimeout: "120"`, which is no duration, stopped the program | Each call fails with `Relay.Error`, reason `InvalidOption` |

```ts
// a relay that is always there
const changes = Stream.concat(Stream.succeed({ _tag: "Connected" } as const), Stream.never);
```

- **The reasons of `Relay.Error`** have `InvalidOption` too.
- **A message can have `until`,** the time after which it is of no use. A relay of your own should not send it after that.

**New**

- **[`Relay.changes`](https://ethect.dev/walletconnect/relay/)** is `Idle`, `Connecting`, `Connected`, or `Away` with `since` and `error`:

  ```ts
  Relay.changes.pipe(
    Stream.runForEach((state) => showOffline(state._tag === "Away" ? state.since : undefined)),
  );
  ```

- **[`Relay.webSocket`](https://ethect.dev/walletconnect/relay/)** takes a `URL` too.
- **[`limits`](https://ethect.dev/walletconnect/server/)** of `RelayServer` has `sockets`, `socketsPerClient`, `unacknowledged` and `topics`. A client over one is told to come back, or is let go.

**Repaired**

- A request made before a computer slept went out when it woke, an hour late: a wallet could be asked to pay again. Nothing is sent after its time.
- An error for a request that was given up could be taken for the answer to the next one, said to be refused while the relay had it.
- A message for a topic nobody listened to at that instant was answered and dropped. The relay keeps it.
- A tab the browser froze left the others deaf for up to 23 seconds. It gives its place to another at once.
- In a frame without locks or channels, each call waited for ever. The page connects by itself.
- After a day, when its token ran out, a program heard nothing for five minutes. It connects again at once.
- With the clock of a phone set back an hour, a dead socket passed for a good one for that hour.
- `RelayServer` could be made to hold up to 100 megabytes for one client whose frame has no end. It lets go after 4.
- With Effect 4.2.2, `RelayServer` did not count the answers a client left unread. It lets go of one that has 8 MB.
