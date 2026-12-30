# connect

One page that connects every kind of wallet, in React: an extension, a phone, a passkey, the app
around the page, and a key of the local node. One setup and one tag, `<ethect-wallet>`.

```sh
vp install
cd examples/connect && vp run dev
```

You need [Foundry](https://getfoundry.sh). `dev` builds the library, then starts a local chain, and
someone to play each wallet. No account, no phone and no project id is needed. Open it on this machine: a
phone on your network gets the page with `--host`, but neither the chain nor the relay behind it.

| Pick                                | What answers                                                                            |
| ----------------------------------- | --------------------------------------------------------------------------------------- |
| Batching Wallet, Plain Wallet       | two test extensions, which ask you in a window of the page                              |
| Coinbase Wallet                     | a popup that approves by itself                                                         |
| Local key                           | an account of the local node, with no prompt. It is not in a build                      |
| MetaMask, any app, or WalletConnect | a phone that approves by itself. Press "Copy link": that is the phone scanning the code |
| Safe                                | the link at the bottom opens the page inside a Safe, which is then connected by itself  |

Then sign, pay, pick another wallet, and reload the page.

## What to look at

| File                                 | Shows                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| [`src/ethect.ts`](src/ethect.ts)     | the setup: six sources of wallets in one list, the button, a connection that is remembered |
| [`src/App.tsx`](src/App.tsx)         | the tag, a signature and a payment. With nobody connected, these open the list first       |
| [`src/errors.ts`](src/errors.ts)     | what went wrong, in words                                                                  |
| [`src/localKey.ts`](src/localKey.ts) | a wallet of your own, from a function that answers requests                                |

The button does the rest, and the page has no line for it: the list, the code to scan, the app that opens
on a phone, the window that the browser blocked, a way back from each, what waits in the wallet, and the
account that stays while another wallet is asked. [Its guide](https://ethect.dev/ui/guides/button/) has
its options. To draw a button and a list of your own over the same wallets, see
[Draw your own](https://ethect.dev/ui/guides/your-own/).

## What it weighs

The JavaScript of a build, minified and gzipped. React is in it.

| The page                           | Gzipped  |
| ---------------------------------- | -------- |
| with extensions alone              | 339.3 kB |
| with every wallet                  | 404.6 kB |
| of which the button                | 133.6 kB |
| of which the Safe                  | 6.8 kB   |
| of which Coinbase Wallet (passkey) | 6.7 kB   |
| of which WalletConnect             | 48.5 kB  |

Remove the lines of a wallet from `src/ethect.ts`, and it is no longer in the build. WalletConnect has
one more in `src/errors.ts`.

## The stand-ins

[`devnet/src/stand-ins`](../devnet/src/stand-ins) plays the wallets that are not in the browser, for
`vp run dev` and the tests. You can skip it, and a build has none of it. It runs beside the page, and
approves everything:

- a relay, which is [`RelayServer`](../devnet/src/stand-ins/relay.ts) of `@ethect/walletconnect/server`
- the phone, which is [`Wallet.unattended`](../devnet/src/stand-ins/server.ts) of
  `@ethect/walletconnect/wallet` over a `TestWallet`
- `TestCoinbase`, behind a popup of this site
- `TestSafe`, behind a page that has the app in a frame

What the page does with them is what it does with the real ones: the same messages, encrypted the same
way, over a real WebSocket, a real popup and a real frame.

## What it leaves out

- **Every app there is.** The list has the eight of `popular`, and a code for any other one.
  `WalletConnect.directory()` adds hundreds.
- **A payment after a reload.** The page forgets the one it was waiting for. [`pay`](../pay) keeps it.
- **Several chains.** The page asks each wallet for one. [`bridge`](../bridge) has two.
- **Signing in to a server.** See [`sign-in`](../sign-in).

## On mainnet

```sh
VITE_REOWN_PROJECT_ID=… VITE_RPC_URL=https://… vp build
```

The project id is made on [dashboard.reown.com](https://dashboard.reown.com). `VITE_RPC_URL` is your
own node. Without it, the page asks the one that the chain names. In `src/ethect.ts`, `app` is what a
wallet shows of your site: its name, and an icon to add as `public/icon.svg`.

## Tests

```sh
vp test                                # the page in Chromium, with each wallet
```

Chromium is installed once: `bunx playwright install chromium`.
