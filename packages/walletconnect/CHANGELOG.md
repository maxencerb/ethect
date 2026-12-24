# @ethect/walletconnect

## 0.1.0-alpha.0

### Minor Changes

- [#161](https://github.com/maxencerb/ethect/pull/161) [`b432f58`](https://github.com/maxencerb/ethect/commit/b432f5893d37cfc151448762c3a47ff6d6bb7413) Thanks [@maxencerb](https://github.com/maxencerb)! - The `reason` of a failure has a tag of its own, `{ _tag: "InsufficientFunds" }`, as that of an `RpcError` always had. `Effect.catchReason` works on every failure that has one.
  
  ```ts
  Tx.send(call).pipe(
    Effect.catchReasons("SignerError", {
      InsufficientFunds: () => show("You do not have enough ETH to pay the network fee"),
      MissingNonce: ({ nonce }) => show(`Nothing was sent at nonce ${nonce} yet`),
    }),
  );
  ```
  
  [A reason has a tag too](https://ethect.dev/reference/errors/#a-reason-has-a-tag-too) lists them, with the fields a reason may carry.
  
  **Breaking: the `reason` of `Signer.Error`, `Tx.Unsupported`, `Ens.Error` and `Transaction.Error` is an object, and no longer a string.** The compiler shows each comparison. **A reason written in a text compiles and says `[object Object]`: look for `${error.reason}`.**
  
  ```ts
  // before
  if (error.reason === "ChainMismatch") log(`Refused: ${error.reason}`);
  // after
  if (error.reason._tag === "ChainMismatch") log(`Refused: ${error.reason._tag}`);
  ```
  
  **Breaking: the reasons of `Tx.Unsupported` begin with a capital:** `Atomic`, `UpgradeRejected`, `Capability`, `Gas`, `Signing` and `Simulation`. The option of `Tx.send` stays `batch: "atomic"`.
  
  ```ts
  // before
  error.reason === "upgradeRejected";
  // after
  error.reason._tag === "UpgradeRejected";
  ```
  
  **Breaking: a `Signer.Error`, a `Tx.Unsupported` or an `Ens.Error` that alpha.6 wrote as JSON is not read.** `Err.schema` writes `"reason": { "_tag": "ChainMismatch" }` where it wrote `"reason": "ChainMismatch"`. Release a server and its pages together, and drop the failures you stored.

- [#113](https://github.com/maxencerb/ethect/pull/113) Thanks [@maxencerb](https://github.com/maxencerb)! - The first version of `@ethect/walletconnect`: an app shows a code, the wallet on a phone scans it, and signs and sends for the app.
  
  ```ts
  const WalletConnectLive = WalletConnect.layer({ projectId, metadata, chains: [mainnet, base] }).pipe(
    Layer.provide([Wallets.storage, Socket.layerWebSocketConstructorGlobal]),
  );
  const Sources = Wallets.all(Wallets.browser, WalletConnect.wallets);
  ```
  
  See [WalletConnect](https://ethect.dev/guides/walletconnect/).

- [#149](https://github.com/maxencerb/ethect/pull/149) Thanks [@maxencerb](https://github.com/maxencerb)! - `@ethect/walletconnect/wallet` makes a wallet that the apps of WalletConnect can reach: it reads their code, has your screens asked, and answers with the `Signer` in context. See [Write a wallet](https://ethect.dev/guides/walletconnect-wallet/).

- [#152](https://github.com/maxencerb/ethect/pull/152) Thanks [@maxencerb](https://github.com/maxencerb)! - `@ethect/walletconnect/server` is a relay to run yourself, for tests, for development with no network, and for an app and a wallet that are both yours. See [its page](https://ethect.dev/walletconnect/server/).

### Patch Changes

- Updated dependencies [[`450eb44`](https://github.com/maxencerb/ethect/commit/450eb44d556955abdf6087ca315408c84f35eaeb), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`96b81dd`](https://github.com/maxencerb/ethect/commit/96b81ddd420e898c58cebd07786314d34cd03648), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`fa78905`](https://github.com/maxencerb/ethect/commit/fa7890525dc282af28f5ae654e21295337c56393), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`0391aca`](https://github.com/maxencerb/ethect/commit/0391aca2c75322f632c37fc461cb3ce0b254070c), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`071cfa8`](https://github.com/maxencerb/ethect/commit/071cfa8302ff693d609d31327816b62de5922b22), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`d30c0ea`](https://github.com/maxencerb/ethect/commit/d30c0eae31d7b156df3723be3049f54f5801e48e), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`c597039`](https://github.com/maxencerb/ethect/commit/c597039035b01d139828811c14ebee16a97a2fe0), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`e639261`](https://github.com/maxencerb/ethect/commit/e6392612dcb069b45db42e2b07c0dfa19878a63d), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`c597039`](https://github.com/maxencerb/ethect/commit/c597039035b01d139828811c14ebee16a97a2fe0), [`96b81dd`](https://github.com/maxencerb/ethect/commit/96b81ddd420e898c58cebd07786314d34cd03648), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`9a0241a`](https://github.com/maxencerb/ethect/commit/9a0241a0adec4f674d0da3bcd4b12bc47dd56f40), [`9a0241a`](https://github.com/maxencerb/ethect/commit/9a0241a0adec4f674d0da3bcd4b12bc47dd56f40), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`b432f58`](https://github.com/maxencerb/ethect/commit/b432f5893d37cfc151448762c3a47ff6d6bb7413), [`96b81dd`](https://github.com/maxencerb/ethect/commit/96b81ddd420e898c58cebd07786314d34cd03648), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`9a0241a`](https://github.com/maxencerb/ethect/commit/9a0241a0adec4f674d0da3bcd4b12bc47dd56f40), [`96b81dd`](https://github.com/maxencerb/ethect/commit/96b81ddd420e898c58cebd07786314d34cd03648), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`57c8a6e`](https://github.com/maxencerb/ethect/commit/57c8a6e6330931ae7ea5a021b08493d7e6a4630e), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`916a5bb`](https://github.com/maxencerb/ethect/commit/916a5bb23519d6713b91e98158d2d51117cccd81), [`83c98d7`](https://github.com/maxencerb/ethect/commit/83c98d73975190f18e305120933210ad03a4110c)]:
  - @ethect/core@0.1.0-alpha.7
