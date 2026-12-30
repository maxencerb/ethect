<p align="center">
  <a href="https://ethect.dev">
    <img alt="ethect — Ethereum, on Effect." src="https://raw.githubusercontent.com/maxencerb/ethect/main/.github/assets/banner.svg" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ethect/ui"><img alt="npm version" src="https://img.shields.io/npm/v/@ethect/ui/alpha?label=npm&color=794db6"></a>
  <a href="https://www.npmjs.com/package/@ethect/ui"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@ethect/ui?color=794db6"></a>
  <a href="https://github.com/maxencerb/ethect/actions/workflows/release.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/maxencerb/ethect/release.yml?branch=main&label=CI"></a>
  <img alt="TypeScript types" src="https://img.shields.io/npm/types/@ethect/ui?color=794db6">
  <a href="https://github.com/maxencerb/ethect/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/npm/l/@ethect/ui?color=794db6"></a>
  <a href="https://ethect.dev/ui/guides/button/"><img alt="Documentation" src="https://img.shields.io/badge/docs-ethect.dev-794db6"></a>
</p>

# @ethect/ui

A wallet button for any page, on [`@ethect/core`](https://www.npmjs.com/package/@ethect/core). People
pick a wallet, see their account and switch network. Your app signs and pays with what they picked.

It asks for no configuration of its own. The list has the wallets that you gave `Connection.page`, and
the networks are the ones that you gave `Transport.chains`.

## Install

```bash
npm install @ethect/ui@alpha @ethect/core@alpha effect
```

## The button

```ts
import { Effect, Layer, ManagedRuntime } from "effect";
import { FetchHttpClient } from "effect/http";
import { Connection, Transport, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { WalletUi } from "@ethect/ui";

const App = WalletUi.element().pipe(
  Layer.provideMerge(Connection.page({ wallets: Wallets.browser })),
  Layer.provideMerge(
    Transport.chains([mainnet.pipe(Transport.http()), base.pipe(Transport.http())]),
  ),
  Layer.provide(FetchHttpClient.layer),
);

const runtime = ManagedRuntime.make(App);
runtime.runFork(Effect.void); // a runtime starts with its first program: the tag is there from now on
```

```html
<ethect-wallet></ethect-wallet>
```

In HTML, write the end tag: with `<ethect-wallet />`, the rest of the page is inside the button, and is
not shown.

It is a custom element, for HTML, React, Vue or anything else that writes tags. Its shadow root keeps
the CSS of your page out. CSS variables on the tag still reach it.

## Use the wallet

Call `onSign` from a click. `WalletUi.connect` opens the list if nobody is connected.

```ts
import { Signer } from "@ethect/core";

const hello = Effect.gen(function* () {
  const { accounts } = yield* WalletUi.connect;
  return yield* Signer.signMessage(`Hello from ${accounts[0]}`);
});

const onSign = () => runtime.runPromiseExit(hello);
```

While the wallet waits for an answer, the button says so. On a phone it gives the link that opens the
app of the wallet.

## Make it yours

The look is CSS variables, or a `theme`. English is built in, and the other languages are in
`@ethect/ui/locales`.

```css
ethect-wallet {
  --ethect-accent: rebeccapurple;
  --ethect-button-radius: 8px;
}
```

The options go in the `WalletUi.element()` of the first example:

```ts
import { ar, de, fr, ja } from "@ethect/ui/locales";

const Mine = WalletUi.element({
  show: ["avatar", "name", "balance"],
  theme: { accent: "rebeccapurple", buttonRadius: "8px" },
  locales: [ar, de, fr, ja], // the tag takes the language of the page
});
```

## In an app made with effect/ui

The tag is made of [effect/ui](https://effect.website) components, and they are exported:
`WalletButton`, `WalletList`, `WalletAccount`, `WalletNetworks` and `WalletRequest`. `WalletUi.layer()`
gives them what they need.

```ts
import type { Html } from "effect/ui/html";
import { WalletButton } from "@ethect/ui";
import "@ethect/ui/styles.css";

const header = <M>(h: Html.H<M>) =>
  h.header(h.h1("My app"), WalletButton(h, { props: { show: ["avatar", "name", "balance"] } }));
```

The balance is a query, `WalletUi.GetBalance`. Your own components can show it too, and a Command that
pays has it read again with `invalidates: () => [WalletUi.GetBalance]`.

## With your own markup

`Headless` has the same components with no look: what they know and do, and parts for your own elements.

```ts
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

[Draw your own](https://ethect.dev/ui/guides/your-own/) goes from the tag to a button that is all yours, and
has the same in React.

## Read more

- [Add the button](https://ethect.dev/ui/guides/button/), step by step
- [Every wallet](https://ethect.dev/ui/guides/wallets/): phones, passkeys and the Safe around the page
- [Sign and pay](https://ethect.dev/ui/guides/sign/)
- [Switch network](https://ethect.dev/ui/guides/networks/)
- [Change the look](https://ethect.dev/ui/guides/look/)
- For a coding agent, [`AGENTS.md`](https://ethect.dev/getting-started/work-with-an-agent/) and `docs/`, in the package
