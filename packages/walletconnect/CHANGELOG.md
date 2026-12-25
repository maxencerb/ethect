# @ethect/walletconnect

## 0.1.0-alpha.1

### Patch Changes

- [#163](https://github.com/maxencerb/ethect/pull/163) [`0cfcf52`](https://github.com/maxencerb/ethect/commit/0cfcf52088f6a65b6ef052cbfbaa245ae3b89fc4) Thanks [@maxencerb](https://github.com/maxencerb)! - When another program uses the nonce of your smart account first, or deploys the account, a wallet answers `400` for the calls once that is 10 blocks deep, and after 15 seconds at least when an operation did it. It answers `100` until then. Before, it answered `400` at once: an app that asks for the calls again could have them paid twice after a reorg. See [several calls](https://ethect.dev/walletconnect/wallet/request/#several-calls).
- Updated dependencies [[`baf0b79`](https://github.com/maxencerb/ethect/commit/baf0b7947c041bd913eac69b5fb8a4cc1c5b07da), [`0cfcf52`](https://github.com/maxencerb/ethect/commit/0cfcf52088f6a65b6ef052cbfbaa245ae3b89fc4), [`b90a811`](https://github.com/maxencerb/ethect/commit/b90a811afda40e942db1f1f13238b5211a931618), [`4edb45f`](https://github.com/maxencerb/ethect/commit/4edb45f6bb19b3ff6516da85cd8166e63b383f9d), [`d71f040`](https://github.com/maxencerb/ethect/commit/d71f0405ffcfbfecdb70f50380ca0ef22528d9f3)]:
  - @ethect/core@0.1.0-alpha.8

## 0.1.0-alpha.0

### Minor Changes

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

- Updated dependencies:
  - @ethect/core@0.1.0-alpha.7
