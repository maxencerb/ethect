<p align="center">
  <a href="https://ethect.dev">
    <img alt="ethect — Ethereum, on Effect." src="https://raw.githubusercontent.com/maxencerb/ethect/main/.github/assets/banner.svg" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ethect/walletconnect"><img alt="npm version" src="https://img.shields.io/npm/v/@ethect/walletconnect/alpha?label=npm&color=794db6"></a>
  <a href="https://www.npmjs.com/package/@ethect/walletconnect"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@ethect/walletconnect?color=794db6"></a>
  <a href="https://github.com/maxencerb/ethect/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/maxencerb/ethect/ci.yml?branch=main&label=CI"></a>
  <img alt="TypeScript types" src="https://img.shields.io/npm/types/@ethect/walletconnect?color=794db6">
  <a href="https://github.com/maxencerb/ethect/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/npm/l/@ethect/walletconnect?color=794db6"></a>
  <a href="https://ethect.dev/guides/walletconnect/"><img alt="Documentation" src="https://img.shields.io/badge/docs-ethect.dev-794db6"></a>
</p>

# @ethect/walletconnect

WalletConnect on [Effect](https://effect.website), for
[`@ethect/core`](https://www.npmjs.com/package/@ethect/core). Your page shows a QR code, people scan it
with the wallet on their phone, and your app signs and sends with that wallet.

It is written from the [WalletConnect specifications](https://specs.walletconnect.com/2.0/), with no
part of the WalletConnect SDK in it. It is not affiliated with WalletConnect or Reown.

## Install

```bash
npm install @ethect/walletconnect@alpha @ethect/core@alpha effect
```

You also need a project id, made on [dashboard.reown.com](https://dashboard.reown.com), and a library
that draws QR codes, such as [`qrcode.react`](https://www.npmjs.com/package/qrcode.react).

## A program

```ts
import { Effect, Layer } from "effect";
import { Socket } from "effect/socket";
import { Signer, Wallets } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { WalletConnect } from "@ethect/walletconnect";

// Draws a text as a QR code, with the library you like.
declare const showQrCode: (text: string) => void;

const program = Effect.gen(function* () {
  const { uri, approval } = yield* WalletConnect.connect();
  showQrCode(uri);

  const session = yield* approval; // the user scans the code, and approves
  return yield* Signer.signMessage("Hello").pipe(Effect.provide(session.signer));
});

const WalletConnectLive = WalletConnect.layer({
  projectId: "…", // made on https://dashboard.reown.com
  metadata: {
    name: "Example",
    description: "An example",
    url: "https://example.com",
    icons: ["https://example.com/icon.png"],
  },
  chains: [mainnet, base], // what the wallet is asked for
}).pipe(
  Layer.provide(Wallets.storage), // where sessions are kept: localStorage, or memory without it
  Layer.provide(Socket.layerWebSocketConstructorGlobal), // how a socket is opened
);

const signature = await program.pipe(Effect.provide(WalletConnectLive), Effect.runPromise);
```

A session works for as long as its layer is open: a page keeps the layer in a `ManagedRuntime`.

## What it does

- **A session is a wallet like any other.** It is an EIP-1193 provider, and its `signer` works with
  every function of ethect. `WalletConnect.wallets` puts it in a wallet picker, under the name of the
  wallet on the phone.
- **It is there on the next visit.** The session is in the `KeyValueStore` you provide. So is a code
  whose page was closed while the user approved.
- **It never says to pay again when the wallet may have paid.** "Nothing was sent" is only said when it is
  certain. Else the message says to look in the wallet first.
- **The tabs of a site share one socket.** A request in one tab is answered in that tab.
- **The relay is a service.** Reown's, which every wallet is on, or any other.
- **Every failure is typed**, with a message that says what to do. The keys are `Redacted` in memory,
  and in no failure, log or span.
- **Three dependencies, all for cryptography:** `@noble/ciphers`, `@noble/curves` and
  `@noble/hashes`. `effect` and `@ethect/core` are its peer dependencies.

It does not use Verify, Reown's service that tells a wallet which site is asking. Some wallets will say
they could not verify your site. Everything works all the same:
[the guide](https://ethect.dev/guides/walletconnect/#what-the-wallet-says-of-your-site) says why.

## What it was tried with

Reown's relay, and Reown's own wallet kit (`@reown/walletkit` 1.2.10). No wallet on a real phone has been
tried yet, nor the current version of the kit. If one misbehaves,
[open an issue](https://github.com/maxencerb/ethect/issues).

## What is in the box

| Import from                   | Holds                                                    |
| ----------------------------- | -------------------------------------------------------- |
| `@ethect/walletconnect`       | `WalletConnect`: an app's side                           |
| `@ethect/walletconnect/relay` | `Relay`: what carries the messages, and cannot read them |

## Documentation

- [Connect with WalletConnect](https://ethect.dev/guides/walletconnect/): a code, a wallet picker, a
  phone, the next visit, and what others can read.
- [The reference](https://ethect.dev/walletconnect/) of each function.

## Status

Alpha: the versions are published under the `alpha` tag of npm, and the API can still change from one
to the next.

## License

[MIT](LICENSE)
