---
"@ethect/core": minor
---

`Tx.preview` says what calls give an account, what they take from it and what somebody else may take afterwards, for a person to read before they sign.

```ts
const { changes, approvals, unread } = yield* Tx.preview(
  [Erc20(USDC).approve(VAULT, 500_000_000n), Erc4626(VAULT).deposit(100_000_000n, me)],
  { from: me, metadata: true },
);
// changes    [{ _tag: "Token", token: USDC, before, after, diff: -100_000_000n, symbol: "USDC", decimals: 6 },
//             { _tag: "Token", token: VAULT, before, after, diff: 86_947_190_552_000_000_000n, … }]
// approvals  [{ _tag: "Token", token: USDC, spender: VAULT, amount: 400_000_000n, … }]
// unread     []
```

- **`changes`** has ether, ERC-20, ERC-721, ERC-1155 and ERC-6909, each balance read before the calls and after them in one `eth_simulateV1`. A token that keeps a fee is right: nothing is summed from events.
- **`approvals`** has what a spender may take after the calls and could not before: an amount of a token, one NFT, or all there is in a contract. An approval that the calls use up is not in it.
- **`unread`** has what the calls lead to and could not be read. An empty list of changes is only complete when this one is empty too.
- **The tokens are found** in the events of the calls and in their targets. Name those you expect in `tokens` and it takes one request, two otherwise.
- **`metadata: true`** reads the symbol and the decimals too, in the same request.
- **`account`** previews for someone else than the sender.
- It gives `results` and `gas` as `Tx.simulate` does, and fails as it does when a call reverts. A node without `eth_simulateV1` fails with `Tx.Unsupported` `"simulation"`.

`Ev.ether` is the address the logs of ether come from, since the Glamsterdam fork.

Nothing changes for a program that uses neither.
