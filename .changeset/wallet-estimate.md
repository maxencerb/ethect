---
"@ethect/walletconnect": minor
---

`Wallet.estimate(request)` says what a request costs before the user says yes, and gives the request to answer: the gas and the highest fee of its transaction are set, and the signer goes no higher than what was shown. On a chain with no base fee the signer asks the price again when it sends, and may pass it.

```ts
const { maxFee, request } = yield* Wallet.estimate(asked);
const yes = yield* confirm(request.ask, maxFee);
yield* yes ? Wallet.answer(request) : request.reject;
```
