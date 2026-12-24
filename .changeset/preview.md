---
"@ethect/core": minor
---

`Tx.preview` says what calls give an account and take from it, for a person to read before they sign.

```ts
const { changes } = yield* Tx.preview(
  [Erc20(USDC).approve(VAULT, amount), Erc4626(VAULT).deposit(amount, me)],
  { from: me, metadata: true },
);
// [{ _tag: "Token", token: USDC, before, after, diff: -100_000_000n, symbol: "USDC", decimals: 6 },
//  { _tag: "Token", token: VAULT, before, after, diff: 86_947_190_552_000_000_000n, … }]
```

- **Ether, ERC-20, ERC-721 and ERC-1155**, each balance read before the calls and after them in one `eth_simulateV1`. A token that keeps a fee is right: nothing is summed from events.
- **The tokens are found** in the events of the calls and in their targets. Name those you expect in `tokens` and it takes one request, two otherwise.
- **`unread`** has the tokens that moved and whose balance could not be read.
- **`metadata: true`** reads the symbol and the decimals too, in the same request.
- **`account`** previews for someone else than the sender.
- It gives `results` and `gas` as `Tx.simulate` does, and fails as it does when a call reverts. A node without `eth_simulateV1` fails with `Tx.Unsupported` `"simulation"`.

Nothing changes for a program that does not use it.
