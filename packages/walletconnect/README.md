<p align="center">
  <a href="https://ethect.dev">
    <img alt="ethect — Ethereum, on Effect." src="https://raw.githubusercontent.com/maxencerb/ethect/main/.github/assets/banner.svg" width="100%">
  </a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@ethect/walletconnect"><img alt="npm version" src="https://img.shields.io/npm/v/@ethect/walletconnect/alpha?label=npm&color=794db6"></a>
  <a href="https://www.npmjs.com/package/@ethect/walletconnect"><img alt="npm downloads" src="https://img.shields.io/npm/dm/@ethect/walletconnect?color=794db6"></a>
  <a href="https://github.com/maxencerb/ethect/actions/workflows/release.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/maxencerb/ethect/release.yml?branch=main&label=CI"></a>
  <img alt="TypeScript types" src="https://img.shields.io/npm/types/@ethect/walletconnect?color=794db6">
  <a href="https://github.com/maxencerb/ethect/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/npm/l/@ethect/walletconnect?color=794db6"></a>
  <a href="https://ethect.dev/walletconnect/guides/connect/"><img alt="Documentation" src="https://img.shields.io/badge/docs-ethect.dev-794db6"></a>
</p>

# @ethect/walletconnect

WalletConnect on [Effect](https://effect.website), for
[`@ethect/core`](https://www.npmjs.com/package/@ethect/core). Your page shows a QR code, people scan it
with the wallet on their phone, and your app signs and sends with that wallet.

It is written from the [WalletConnect specifications](https://specs.walletconnect.com/2.0/), with no
part of the WalletConnect SDK in it. It is not affiliated with WalletConnect or Reown.

You can also [make a wallet](#a-wallet) that any app with a WalletConnect button can connect to.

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
  Layer.provide(Socket.layerWebSocketConstructorGlobal),
);

const signature = await program.pipe(Effect.provide(WalletConnectLive), Effect.runPromise);
```

A session works for as long as its layer is open: a page keeps the layer in a `ManagedRuntime`.

## A wallet

`@ethect/walletconnect/wallet` reads the code an app shows, and gives your screens what the app proposes and
asks. A key, a hardware wallet or a smart account signs: any `Signer` of ethect.

```ts
import { Wallet } from "@ethect/walletconnect/wallet";

// Your screen: shows two buttons, and closes when it is interrupted.
declare const confirm: (question: Wallet.Proposal | Wallet.Request) => Effect.Effect<boolean>;

const onProposal = Effect.fnUntraced(function* (proposal: Wallet.Proposal) {
  const yes = yield* confirm(proposal);
  if (yes !== true) return yield* proposal.reject;
  yield* proposal.approve({ chains: [mainnet, base], accounts: yield* Signer.accounts });
});

const onRequest = Effect.fnUntraced(function* (request: Wallet.Request) {
  const yes = yield* confirm(request);
  yield* yes === true ? Wallet.answer(request) : request.reject;
});

const wallet = Wallet.run({ onProposal, onRequest });
// `Wallet.pair(uri)`, with the text of the code that was scanned, does the rest.
```

- **What is shown is what is signed.** `request.ask` is read and checked, and it is the object that gets
  signed. What an app hides beside it is taken out, and what it hides in a text is written out.
- **Nothing is done twice.** A wallet that is closed while it sends does not send again: the app is told to
  look first.
- **A question closes when nobody waits for its answer**: the app is gone, or the time is over.
- **An app gets only the chains and methods it asked for**, and only those your wallet has.

[The guide](https://ethect.dev/walletconnect/guides/wallet/) has the whole program, and each screen.

## What it does

- **A session is an EIP-1193 provider.** Its `signer` provides `Signer` and `Sender` for the methods the
  wallet supports. `WalletConnect.wallets` puts the session in a wallet picker, under the name of the
  wallet on the phone. `WalletConnect.apps` lists Rainbow, Zerion and the others by their names, each with a
  code of its own. `WalletConnect.directory` adds hundreds more, when the user asks for all wallets.
- **It is there on the next visit.** The session is in the `KeyValueStore` you provide. So is a code
  whose page was closed while the user approved.
- **It never says to pay again when the wallet may have paid.** "Nothing was sent" is only said when it is
  certain. Else the message says to look in the wallet first.
- **The tabs of a site share one socket** when they share storage and the browser has Web Locks and
  `BroadcastChannel`. Modern browsers provide both over HTTPS.
- **The relay is a service.** Reown's, which every wallet is on, or your own, for a wallet of yours.
  [`RelayServer`](https://ethect.dev/walletconnect/server/) is one to run yourself, for tests with no
  network, or for an app and a wallet that are both yours.
- **Every failure is typed**, with a message that says what to do. The keys are `Redacted` in memory,
  and in no failure, log or span.
- **Two dependencies, both for cryptography:** `@noble/curves` and `@noble/hashes`. `effect` and
  `@ethect/core` are its peer dependencies.

It does not use Verify, Reown's service that tells a wallet which site is asking. Some wallets will say
they could not verify your site. Everything works all the same:
[the documentation](https://ethect.dev/walletconnect/#what-the-wallet-says-of-your-site) says why.

## What it was tried with

Reown's relay, with Reown's own code on the other side: the wallet kit (`@reown/walletkit` 1.2.10) for an app,
and `@walletconnect/universal-provider` 2.21.8 for a wallet. No wallet on a real phone has been tried yet, nor
the current versions of the two. If one misbehaves,
[open an issue](https://github.com/maxencerb/ethect/issues).

## What is in the box

| Import from                    | Holds                                                    |
| ------------------------------ | -------------------------------------------------------- |
| `@ethect/walletconnect`        | `WalletConnect`: an app's side                           |
| `@ethect/walletconnect/apps`   | The phone apps that people have, one constant for each   |
| `@ethect/walletconnect/wallet` | `Wallet`: a wallet's side                                |
| `@ethect/walletconnect/relay`  | `Relay`: what carries the messages, and cannot read them |
| `@ethect/walletconnect/server` | `RelayServer`: a relay to run yourself                   |

## Documentation

- [Show a QR code](https://ethect.dev/walletconnect/guides/connect/): connect, sign in and send, with the
  wallet of a phone.
- [Answer an app](https://ethect.dev/walletconnect/guides/wallet/): the screens of a wallet.
- [Run your own relay](https://ethect.dev/walletconnect/guides/relay/), in place of Reown's.
- [The reference](https://ethect.dev/walletconnect/) of each function.
- For a coding agent, [`AGENTS.md`](https://ethect.dev/getting-started/work-with-an-agent/) and `docs/`, in the
  package.

## Status

Alpha: the versions are published under the `alpha` tag of npm, and the API can still change from one
to the next.

## License

[MIT](LICENSE)
