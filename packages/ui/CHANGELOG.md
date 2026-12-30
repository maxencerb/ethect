# @ethect/ui

## 0.1.0-alpha.1

### Patch Changes

- [#196](https://github.com/maxencerb/ethect/pull/196) [`ba41f54`](https://github.com/maxencerb/ethect/commit/ba41f54fa4e04cc29ac9f7dae7b5b36afa3a36cc) Thanks [@maxencerb](https://github.com/maxencerb)! - **The balance is a query of effect/ui, and so is what the wallet can do.** Your own components can show them, and share one answer with the button.
  
  **What breaks**
  
  | Before | Now |
  | --- | --- |
  | `ui.balance` and `ui.capabilities` of the service `WalletUi` | `WalletUi.GetBalance` and `WalletUi.GetCapabilities`: a component takes them in its `queries`, a program follows them with `.changes(…)` |
  | `WalletUi.Balance` and `WalletUi.Capabilities`, the types | `Query.Result<typeof WalletUi.GetBalance>` and `Query.Result<typeof WalletUi.GetCapabilities>` |
  | A test that gives a `WalletUi` of its own | It gives the two queries too: `WalletUi.GetBalance.toLayer(() => Effect.succeed(1n))` |
  
  A page with the button is 21 kB larger, gzipped: that is `Query`. A page that has a query of effect/ui already grows by 1 kB.
  
  **New**
  
  - **[`WalletUi.GetBalance`](https://ethect.dev/ui/#getbalance)** is what an account has on a chain. Have it read again once a payment is over, so that the button does not show the old balance for up to 15 seconds:
  
    ```ts
    yield* WalletUi.GetBalance.invalidate(); // in a program
    class Pay extends Command.Service<Pay>()("Pay", { invalidates: () => [WalletUi.GetBalance] }) {} // in effect/ui
    ```
  
  - **[`WalletUi.GetCapabilities`](https://ethect.dev/ui/#getcapabilities)** is what the connected wallet can do: batches, gas paid by the site, money added on the way.
- Updated dependencies [[`76cd93d`](https://github.com/maxencerb/ethect/commit/76cd93d21de93ca62ca2497208a28a8626828f8f), [`76cd93d`](https://github.com/maxencerb/ethect/commit/76cd93d21de93ca62ca2497208a28a8626828f8f), [`b2a6b13`](https://github.com/maxencerb/ethect/commit/b2a6b134f215fac97fda7951c022bba09e6b6182)]:
  - @ethect/core@0.1.0-alpha.13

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
