---
"@ethect/walletconnect": minor
---

`@ethect/walletconnect/wallet`: a wallet that the apps of WalletConnect can reach. It was tried against `@walletconnect/universal-provider` 2.21.8 on Reown's relay.

```ts
const onProposal = Effect.fnUntraced(function* (proposal: Wallet.Proposal) {
  if (!(yield* confirm(`Connect to ${proposal.app.name}?`))) return yield* proposal.reject;
  yield* proposal.approve({ chains: [mainnet, base], accounts: yield* Signer.accounts });
});

const onRequest = Effect.fnUntraced(function* (request: Wallet.Request) {
  const yes = request.ask._tag === "Read" || (yield* confirm(request.ask));
  yield* yes ? Wallet.answer(request) : request.reject;
});
```

- `Wallet.pair` reads the code an app shows. `Wallet.proposals` has the apps that wait for a yes, and `Wallet.requests` what they ask since.
- `request.ask` is what the app asks, read and checked: it is what gets signed, and so what to show. A chain, an account or a method that is not of the session is refused before anybody sees it.
- `Wallet.answer` signs and sends with the `Signer` in context, on the chain of the request. It is done once: a wallet that is closed in the middle does not do it again, and the app is told that it may have been done. `request.answerWith` gives the same to a method of your own.
- `Wallet.unattended` says yes to everything, for the tests of an app.
