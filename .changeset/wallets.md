---
"@ethect/core": minor
---

**The wallets of a page are one layer, `Connection.page`, and a payment no longer goes out on a chain or an account its user has left.**

**What breaks**

| Before | Now |
| --- | --- |
| `state.status === "connected"` | `state._tag === "Connected"`, and `"Connecting"`, `"Reconnecting"`, `"Disconnected"` |
| `Wallets.all(Wallets.browser, CoinbaseWallet.wallets)` | `Wallets.all([Wallets.browser, CoinbaseWallet.wallets])` |
| `Signer.connected({ capabilitiesRequestTimeout: "2 seconds" })` | `Signer.connected({ capabilitiesTimeout: "2 seconds" })` |
| A payment from an account the user had left went to the wallet | `Signer.Error`, reason `Unauthorized`: nothing is asked |
| `Connection.switchChain` while the wallet shows a payment for another chain | `Signer.Error`, reason `RequestPending` |
| A payment while the wallet asks its user to go to another chain | `Signer.Error`, reason `RequestPending` |

WalletConnect and Coinbase Wallet are told the chain of each request, so a change of chain and a payment do not refuse each other there. A provider of your own says the same with `namesChain: true`.

The compiler does not find every use of the old `status`. Search your code for it:

- a state that is `any` or cast: `(state as any).status === "connected"` is never true;
- `"status" in state`, and `Match.when({ status: "connected" })`.

A wallet kept by `Connection.toJson` or the cookie is found again. A state you stored with `JSON.stringify` starts as `Disconnected` once.

A page can go from `Disconnected` to `Connected` long after it opened, when its wallet is unlocked: follow `Connection.changes`.

**New**

- **[`Connection.page`](https://ethect.dev/reference/connection/page/)** is the list of wallets, the connection and the signer. A cookie remembers the wallet for a year, and the wallet is asked again when the page opens. `remember: false` does neither.

  ```ts
  const App = Layer.merge(
    Connection.page({ wallets: Wallets.browser }),
    Transport.layer(mainnet),
  ).pipe(Layer.provide(FetchHttpClient.layer));
  ```

- **[`SignOnly.page`](https://ethect.dev/reference/sign-only/page/)** is the same for a page that signs in and sends nothing.
- **[`chainId` of `Signer.Rejected`](https://ethect.dev/reference/signer/#failures)** is there when the user refused a change of chain, and not the payment. A page can then say which network to accept.
- **[`Wallets.find(id)`](https://ethect.dev/reference/wallets/)** gives a wallet, and `Wallets.info(wallet)` its `id`, `name` and `icon` as plain data.
- **[`Eip1193.Deadline`](https://ethect.dev/reference/eip1193/)** tells a wallet when the program gives up. Over WalletConnect, the phone then drops the request.
- **[`Connection.State`](https://ethect.dev/reference/connection/state/)** is a Schema too, `Connection.Options` is the type of what `Connection.layer` takes, and `Connection.fromJson` takes the `null` of `localStorage`.

**Repaired**

- A payment for one chain could be made on another: Rainbow signs on the chain it is on when approved, and a change of chain waited beside the payment.
- A wallet that waits for the receipt and says that the transaction reverted was read as "not sent". The send fails with `Tx.Lost`.
- A `Connection.connect` given up as it started could still ask the wallet, and connect the page later. Two `Connection.reconnect` in a row could ask twice.
- `Connection.connect` stayed `Connecting` for good when the wallet went silent after its user approved. It fails after 10 seconds.
- A remembered wallet that takes more than two seconds to start, or is locked, left the page `Disconnected` until a click. It connects once it answers, with no prompt.
- A page brought back with "Back" was still connected after its user had disconnected on another page.
- A wallet with 79 accounts or more was forgotten: its cookie was longer than a browser keeps.
- A wallet that answers a change of chain a moment before it has moved failed with `ChainMismatch`. It has two seconds.
- A sign-in with a wallet ships 51.5 kB gzipped, from 57.8, and a page that sends an ERC-20 transfer 118.0 kB, from 120.2.
