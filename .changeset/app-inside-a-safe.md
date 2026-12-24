---
"@ethect/core": minor
---

An app opened inside Safe{Wallet} is connected to the Safe around it, and says which owners have signed. It takes two layers of a new entry point, `@ethect/core/safe`. It has not been tried in the real Safe{Wallet} yet.

```ts
import { SafeApp } from "@ethect/core/safe";

const App = Signer.connected().pipe(
  Layer.provideMerge(Connection.layer()),
  Layer.provideMerge(Wallets.all(SafeApp.wallets, Wallets.browser)),
  Layer.provideMerge(SafeApp.layer()), // the page of https://app.safe.global, and no other
  Layer.provideMerge(Transport.layer(mainnet)),
  Layer.provide(FetchHttpClient.layer),
);

// What is submitted waits for the owners, for a minute or for days.
SafeApp.changes(pending); // Confirming 1 of 2 → Confirmed → Executed, with the hash of the transaction
```

- `SafeApp.id` is the `id` of the Safe in a list of wallets.
- `SafeApp.info` and `SafeApp.balances` are the Safe around the page and what it holds. `SafeApp.status` and `SafeApp.changes` say where a transaction stands. `SafeApp.signedMessage` and `SafeApp.signedTypedData` find a signature the owners finished later.
- `SafeApp.changes` goes on through an outage of Safe's service, and fails at once for what another wallet sent, which `Tx.wait` follows. `SafeApp.wallets` has one prompt at a time, as Safe{Wallet} has one window: the next one is refused before it is sent, with `SignerError` `"RequestPending"`.
- A Safe that is slow to load is waited for: the browser says that the page around is Safe{Wallet}, and `SafeApp.Around` is `"asking"` until it answers. The 2 seconds of `SafeApp.layer({ timeout })` hold in a browser that does not say it, such as Firefox before 148.
- `Safe.Status`, `Safe.Progress` and `Safe.Info` are the types of a Safe, wherever it is read from.
- `TestSafe`, in `@ethect/core/testing`, plays Safe{Wallet} around an app on a local node. The test plays the owners: `confirm`, `execute`, `reject`, `fail`, `refuseNext`, `batchNext` for "Add to batch", and `leaveNext` with `sign` and `close` for what a page shows while the window is open. What it executes is in a block when the call is done, on a node that mines by itself. `page.as(owner)` is the page in the browser of another owner, and `page.queue` is what Safe's service has of the Safe: `Safe.waiting`, `Safe.changes` and `Safe.info` read it as a real one. `tokens` are what `SafeApp.balances` gives beside ether. Two of them on one node are two Safes.
- `TestWallet.profiles.safe` answers as Safe{Wallet} does over WalletConnect.
- `Signature.verifyMessage`, `verifyTypedData` and `verify` ask the contract about the empty signature `"0x"`: it is the signature of a message a Safe signed with a transaction.

Breaking changes:

- **One call of a contract account goes by `wallet_sendCalls`** when its wallet says `atomic` is `"supported"`: a Safe over WalletConnect, a smart account of Ambire. `Tx.submit(call)` gives a `Tx.Handle` there. It gave a `Tx.Transactions`, whose hash a Safe has for its owners and no node knows, so `Tx.wait` failed after two minutes. `Tx.fields` are refused there with `Tx.Unsupported` `"signing"`, for one call or several, and so are fields beside a capability: leave them out. Nothing changes for the account of a key, upgraded by EIP-7702 or not.
- **`Tx.Unsupported` has one more `reason`, `"creation"`**: a deployment, a call without `to`, goes in no batch. `Deploy.deterministic` makes it a call like any other.
- **The message of `Tx.Lost`** for a transaction no node knows says that a contract account can answer a hash that is no transaction's.
- **`TestWallet.Profile` has one more `_tag`, `"Safe"`.** A `switch` over it needs the case.
