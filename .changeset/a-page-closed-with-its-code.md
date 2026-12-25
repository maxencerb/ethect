---
"@ethect/walletconnect": patch
---

**A page that the phone closed with its code on screen comes back connected.** The person approved in their wallet, came back, and the page showed a new code: `WalletConnect.sessions` was still empty, and had the session a second later. This program is now right as it stands:

```ts
const [last] = yield* WalletConnect.sessions;
if (last !== undefined) return last;
const { uri, approval } = yield* WalletConnect.connect();
showCode(uri);
return yield* approval;
```

- When a code of an earlier page may still have been approved, the first `sessions` waits until the relay said so: a round trip or two, and 5 seconds at most. With no such code nothing waits, and nothing more is asked. `Connection` reads the same list.
- An approval is found for five minutes after its code ran out. Before, a person who came back after that had to scan again.
- `WalletConnect.changes` does not wait: it has the list as it is, then the session.
