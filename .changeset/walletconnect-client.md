---
"@ethect/walletconnect": minor
---

**A person who approved on their phone comes back to a page that is connected, and a payment on a session that is over is said to be unsent.**

**What breaks**

Install `effect` 4.2.2 or later first, and `@ethect/core` of the same release: the status of a batch is written in other words there, and a provider says that it names the chain of each request.

| Before | Now |
| --- | --- |
| `if (code) draw(code.uri)` on `WalletConnect.code` | `if (Option.isSome(code)) draw(code.value.uri)` |
| `WalletConnect.reasonOf(error)?._tag` | `Option.getOrUndefined(WalletConnect.reasonOf(error))?._tag` |
| `Tx.Lost`, at times, for a payment on a session the wallet had ended | `Signer.Error`, reason `Disconnected`: nothing was sent |
| `WalletConnect.sessions` answered at once | It waits, 5 seconds at most, when the page before was closed with its code on screen |
| A type written by hand for `WalletConnect.layer` | It gives `Relay.Relay` too |

- **`if (code)`** still compiles in places: an `Option` is always there, so it is always true.
- **The reasons of `WalletConnect.Error`** have `InvalidOption` too.

**New**

- **[`WalletConnect.connect({ timeout: "1 minute" })`](https://ethect.dev/walletconnect/connect/)** says how long a code is good for, 5 minutes at most. `approval` then fails with `WalletConnect.Error`, reason `NoAnswer`. `WalletConnect.layer` takes it too.
- **[`Relay.changes`](https://ethect.dev/walletconnect/relay/)** says whether the relay is there. `WalletConnect.layer` gives the relay, so there is nothing more to wire.
- **`Eip1193.Deadline`** of `@ethect/core` travels with a request, and the phone drops it after that.
- **The editor says more:** what a function is for shows where it is called.

A page that a phone closed is right as it stands with this:

```ts
const [last] = yield* WalletConnect.sessions;
if (last !== undefined) return last;
const { uri, approval } = yield* WalletConnect.connect();
showCode(uri);
return yield* approval;
```

**Repaired**

- A payment could be asked twice of a wallet: a tab the browser had stopped sent its request on waking, or said "Nothing was sent" of one the relay had.
- An approval given while the page was closed was lost, and the person had to scan again. The next page finds it, for five minutes after the code ran out.
- A person who approved the code of the page before was not connected: `approval` waited for the new code alone. Interrupting it no longer ends that session.
- A session was ended a minute after a reload, by its own code, while the page went on showing it.
- Two tabs, or two versions of an app in two tabs, undid each other: accounts the wallet had taken away came back, or a session was removed.
- A code that was given up stayed open in the wallet, and its user said yes to an app that had stopped waiting.
- `WalletConnect.code` showed a code for a few seconds after its time.
- keccak256 is about 3.5 times faster, with the newer `@noble/hashes`.
