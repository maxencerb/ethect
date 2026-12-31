# @ethect/ui

## 0.1.0-alpha.2

### Minor Changes

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking:** `WalletButton`, `WalletList`, `WalletAccount`, `WalletNetworks` and `WalletRequest` no longer show their state. Their model is `null`, and their messages are their events. Their names, props, events and requirements are the same: a page that draws them has nothing to change.
  
  A test that sends a message, or reads a model, uses the component of the same name in `Headless`. A page that sent one to a button that it mounted runs `WalletUi.open`.
  
  ```ts
  // before
  const story = yield* Story.make(WalletButton, {});
  story.send({ _tag: "ClickedButton" });
  
  root.send({ _tag: "RequestedOpen", panel: "account" });
  
  // after
  const story = yield* Story.make(Headless.WalletButton, {});
  story.send({ _tag: "ClickedButton" });
  
  yield* WalletUi.open("account");
  ```
  
  A scene that draws a model of its own takes it with `scene.givenChild(Headless.WalletList, model)`. In `Headless`, `ClickedOpenWallet` is there in the place of `ClickedOpenWindow` and `FollowedLink`.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - `Headless` has the button, the list, the account, the networks and the reminder with no look: what they know and do, and parts to put on elements of your own. The drawn components are made over the same parts.
  
  ```ts
  import type { Html } from "effect/ui/html";
  import { Headless } from "@ethect/ui";
  
  const Networks = <M>(h: Html.H<M>) =>
    Headless.WalletNetworks(h, {
      onEmit: () => undefined,
      view: ({ screen, ...parts }) =>
        h.section(
          parts.title(h.h2),
          ...screen.networks.map((network) =>
            parts.network(h.button.key(`${network.id}`), network).children(network.name),
          ),
        ),
    });
  ```
  
  The components reach the wallet with four [Commands](https://ethect.dev/ui/#commands) of `effect/ui`, and so can one of your own: `WalletUi.Pick`, `Move`, `Tell` and `CopyCode`. Its test reads them as data, or runs them with `WalletUi.commands` over a `WalletUi` that it made. `WalletUi.Services` is the type of what `WalletUi.layer` gives, these four with it.
  
  For React, Vue or no framework, the same is there as functions of the state: `Headless.screenOf(state, picked)` says what to show. [Draw your own](https://ethect.dev/ui/guides/your-own/) goes from the tag to a button that is all yours.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking:** for who draws the state of `WalletUi` by themselves, `WalletUi.openWindow` is now `openWallet`: it opens the window that a browser refused, or the app of a phone, whichever waits. A failure of `moving` is an object with its `reason`, as the one of `picked` is, so that a later version can say more of it.
  
  ```ts
  // before
  if (state.waiting?.shows?._tag === "Window") yield* ui.openWindow;
  if (state.moving?.failure === "refused") retry();
  
  // after
  yield* ui.openWallet;
  if (state.moving?.failure?.reason === "refused") retry();
  ```
  
  A press on the button now opens the wallet for a page with `requests="false"` on a phone too, where it opened the account before.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - The package has what a coding agent needs, for the version you installed. `AGENTS.md`, and `CLAUDE.md` with the same text, has whole programs to start from, what does not compile and what loses money. `docs/` has the guides of the site, and `docs/api.md` a line for each function with the file that declares it.
  
  Paste this in the `AGENTS.md` of your project:
  
  ```md
  Before you write or change code that uses `@ethect/core`, read `node_modules/@ethect/core/AGENTS.md`.
  ```
  
  [Work with an agent](https://ethect.dev/getting-started/work-with-an-agent/) has the rest. The download of `@ethect/core` goes from 1.1 MB to 1.4 MB, and nothing is added to what your app ships.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - Every text of a `Language` is optional but its `locale`, and one that is missing is said in English. A text that a later version adds breaks no translation. `Required<Language>` has the compiler ask for each of them, as `Language` did.
  
  ```ts
  import type { Language } from "@ethect/ui/locales";
  
  export const nl: Required<Language> = { locale: "nl" /* , … */ };
  ```

### Patch Changes

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - A wallet that never announced itself is still called "Browser wallet" once another one does. The button said "Wallet injected".

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - The panel of the networks says that a phone can't switch to a network it did not approve when it connected. It said "did not switch network", with a "Try again" that never worked.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - The panel of the account copies the address once the wallet has given it. The one of the last visit is shown while the wallet is asked, and says "Checking your wallet" in place of "Copy address".

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - The button works in Safari before 18.2, as on an iPhone that stays on iOS 16. A press on it opened no list there, and the button went away: the dialog under it reads a style that Safari has since 18.2 only. Before 17.5 it had no colours and no sizes, too. With two buttons in one page, the press crashed the page in Safari 17.4 to 18.2: each button now has a style sheet of its own.
  
  A browser without `light-dark()` now has the light colours, and one without popovers has the list over the page. In Chrome before 121, a program could open the list in a button that the page hides. The browsers it is for are those of 2023 and later: Safari 16.6, Chrome 113, Firefox 121.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - When the clipboard answers late, the account that came since no longer says its address was copied. A late copy of a wallet link no longer keeps the next code open after the list closes.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - Escape closes what waits in the wallet, and not the panel under it, when the page has the focus: a script of the page took it, or in Safari before 18.2 a press on the text.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - `WalletUi.ens` gives the picture that `Ens.avatar` has. A record at the `http:` address of somebody has none: the button draws the landscape of the account.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - On a phone, the button follows a link by itself only when it opens an app or a site: never one that a browser would run in the page. A link to a site opens a tab however its `https:` is written.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - A wallet with a name of more than 64 characters has it cut there. One of a thousand characters pushed the button of its own screen out of sight.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - `Headless.walletsOf` and `Headless.screenOf` put the last wallet used first, as the list does. An app with no networks keeps the order of its wallets when another announces itself.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - The server of the picture of an account is not told which page shows it: the picture is asked for with no referrer. The owner of a name chooses that server.

- [#197](https://github.com/maxencerb/ethect/pull/197) [`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e) Thanks [@maxencerb](https://github.com/maxencerb)! - Two wallets of the list whose names look the same both have their `id` under the name when they are reached in the same way, also when one of them is marked as the one used last, or is being asked. Capitals, accents, the style of a letter, doubled spaces and characters that are not seen make no difference. Neither do letters that are drawn alike, as in "Wallet" and "WaIIet" with two capital i's.
  
  An extension writes its own name. One with any other character beyond ASCII has the `id` under it too: a "MetaMask" written with a Cyrillic letter looks like the other. The `id` `"injected"`, which names no wallet, is not shown for this. A name with nothing to read is replaced by the `id`.
- Updated dependencies [[`af7ca6f`](https://github.com/maxencerb/ethect/commit/af7ca6fd00b6ccf0544c2553c34ba159767f9e0e)]:
  - @ethect/core@0.1.0-alpha.14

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
