# @ethect/walletconnect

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
