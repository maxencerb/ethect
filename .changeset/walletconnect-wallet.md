---
"@ethect/walletconnect": minor
---

**A wallet says what a session would be, and what a payment costs, before its user says yes.**

**What breaks**

| Before | Now |
| --- | --- |
| `proposal.chainIds` | `proposal.required.chainIds`, which the app needs, and `proposal.optional.chainIds` |
| `proposal.methods` | `proposal.required.methods` and `proposal.optional.methods` |
| `Wallet.run` could show an app that connects over a request that was open | One question at a time, of any kind |
| A type written by hand for `Wallet.layer` | It gives `Relay.Relay` too |
| A `Wallet.Wallet` service of your own | It needs `ended: Stream.empty` |

For several questions at once, run `Wallet.proposals` and `Wallet.requests` yourself.

**New**

- **[`proposal.preview(offer)`](https://ethect.dev/walletconnect/wallet/proposal/)** gives the accounts, the methods, the events and the end of the session. After one that failed, `proposal.reject` tells the app why.
- **[`Wallet.estimate(request)`](https://ethect.dev/walletconnect/wallet/request/)** gives the highest fee, and the request to answer: the signer goes no higher than what was shown. On a chain with no base fee, it may.

  ```ts
  const { maxFee, request } = yield* Wallet.estimate(asked);
  const yes = yield* confirm(request.ask, maxFee);
  yield* yes ? Wallet.answer(request) : request.reject;
  ```

- **[`Wallet.ended`](https://ethect.dev/walletconnect/wallet/session/)** is a stream of the sessions that end, and of who ended each: `App`, `Wallet` or `Expired`.
- **[`Relay.changes`](https://ethect.dev/walletconnect/relay/)** says whether an answer can go out now.
- **[`Tx.limit`](https://ethect.dev/reference/tx/options/#limit) around the wallet holds** for all an app has it sign and send. While gas costs more, nothing is signed, and the app is told to ask again later.

**Repaired**

- With a wallet open in two tabs, two payments approved at once took one nonce: one was made, and both apps got its hash. They go one after the other.
- A request the newer version of a wallet had written down was asked of the user a second time by the older one, in another tab.
- An app heard nothing when the tab that signed was closed. It is told that the payment may have been made.
- A wallet closed right after its user said yes to an app asked again, and listed two sessions. It finishes at its next start.
- `proposal.approve` made a session that no app had when the code was too old. It fails with `Ended`.
- On a phone whose clock is five minutes ahead, every code was refused with a message that asked for a new one. The message names the clock.
- `Wallet.run` logged that a question still waits, of a proposal that was over.
