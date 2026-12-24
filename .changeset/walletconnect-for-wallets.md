---
"@ethect/walletconnect": minor
---

`@ethect/walletconnect/wallet`: a wallet that the apps of WalletConnect can reach. It was tried with the official app side, `@walletconnect/universal-provider` 2.21.8, on Reown's relay.

```ts
const onProposal = Effect.fnUntraced(function* (proposal: Wallet.Proposal) {
  const yes = yield* confirm(proposal);
  if (yes !== true) return yield* proposal.reject;
  yield* proposal.approve({ chains: [mainnet, base], accounts: yield* Signer.accounts });
});

const onRequest = Effect.fnUntraced(function* (request: Wallet.Request) {
  const yes = yield* confirm(request);
  yield* yes === true ? Wallet.answer(request) : request.reject;
});

const wallet = Wallet.run({ onProposal, onRequest });
```

- `Wallet.pair` reads the code an app shows. With no network it fails with `Unreachable`, and the same code can be read again: `NoAnswer` is for a code that was used. `Wallet.run` then has your screens asked, one question at a time, and closes a question nobody waits for any more. `Wallet.proposals` has the apps that wait for a yes, and `Wallet.requests` has what they ask after that, for another order.
- `request.ask` is what the app asks, read and checked: it is what gets signed, and so what to show. A chain, an account or a method that is not of the session is refused before anybody sees it. `Wallet.visible` writes out what a text hides.
- `Wallet.answer` signs and sends with the `Signer` in context, on the chain of the request. It is done once: a wallet that is closed in the middle does not do it again, and the app is told that it may have been done. It gives `false` when nobody waited any more, and nothing was done. `request.answerWith` gives the same to a method of your own.
- `Wallet.unattended` says yes to everything, for the tests of an app.
