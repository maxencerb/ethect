# @ethect/ui

## 0.1.0-alpha.0

### Minor Changes

- [#183](https://github.com/maxencerb/ethect/pull/183) [`c733dd7`](https://github.com/maxencerb/ethect/commit/c733dd7ffc81226dd028750eab2aa21eb8e3e3f7) Thanks [@maxencerb](https://github.com/maxencerb)! - **A wallet button for any page: `<ethect-wallet>`, in the new package `@ethect/ui`.** It connects every kind of wallet, shows the account and what its wallet can do, switches network, and says what waits in the wallet.
  
  ```ts
  const Page = WalletUi.element().pipe(
    Layer.provideMerge(Connection.page({ wallets: Wallets.browser })),
    Layer.provideMerge(Transport.chains([mainnet, base].map(Transport.http()))),
    Layer.provide(FetchHttpClient.layer),
  );
  ```
  
  ```html
  <ethect-wallet></ethect-wallet>
  ```
  
  - **[Nothing is said twice](https://ethect.dev/ui/guides/button/)**: the button has the wallets of your `Connection.page` and the chains of your transport.
  - **[Every wallet](https://ethect.dev/ui/guides/wallets/)**: extensions, the apps of phones by their names, any other one by a code, Coinbase Wallet with a passkey, a Safe. Each is one line of `Wallets.all`.
  - **[`WalletUi.connect`](https://ethect.dev/ui/#connect)** gives a program the connection, and opens the list when nobody is connected. `WalletUi.open("networks")` opens a panel from a link of yours.
  - **[Your look](https://ethect.dev/ui/guides/look/)** by CSS variables, light and dark. **[Your language](https://ethect.dev/ui/guides/languages/)**: English is built in, and German, French, Japanese and Arabic are ready.
  - **[The components](https://ethect.dev/ui/guides/components/)** are exported for an app made with effect/ui: the button, the list of wallets, the account, the networks. A server can draw them. effect/ui is experimental, and so are they.
  
  Try it on [connect.ethect.dev](https://connect.ethect.dev).

### Patch Changes

- Updated dependencies [[`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1), [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1), [`8fb0ab2`](https://github.com/maxencerb/ethect/commit/8fb0ab287ce2327a6f8e2f5b42213716a0352413), [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1), [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1), [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1), [`a378776`](https://github.com/maxencerb/ethect/commit/a378776293c9d3ebb998fb7215c2ccd8fcdabca1)]:
  - @ethect/core@0.1.0-alpha.11
