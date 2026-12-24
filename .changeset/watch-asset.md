---
"@ethect/core": minor
---

**`Connection.watchAsset(asset)`** asks the connected wallet to show a token in its list (EIP-747). It succeeds when the wallet took the request, and a person who says no is a `SignerRejected`, as for any other request.

```ts
yield* Connection.watchAsset({
  type: "ERC20",
  options: { address: USDC, symbol: "USDC", decimals: 6 },
});
```

`Wallet.watchAsset` stays, for a provider you hold without a connection. It fails with a `CodecError` when Rabby adds the token, since Rabby answers nothing: `Connection.watchAsset` takes that for a yes.

**`TestWallet` serves `wallet_watchAsset`:** it asks `approve`, then answers `true`, or nothing with `like: TestWallet.profiles.rabby`. Before, the request went to the node.

**Fixed:** a send, a signature or a connection refused by Rabby because another of its windows is open is a `SignerError` with the reason `"RequestPending"`. Rabby says so with the code `4001`, and it was a `SignerRejected`. A Rabby that holds no account is `"Unauthorized"`, for the same reason.
