# connect

One page that connects every kind of wallet, in React: an extension, a phone, a passkey, the app
around the page, and a key of the local node. One list, one dialog, one hook.

```sh
vp install
cd examples/connect && vp run dev
```

You need [Foundry](https://getfoundry.sh). `dev` builds the library, then starts a local chain, and
someone to play each wallet. No account, no phone and no project id is needed.

| Pick                           | What answers                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| Batching Wallet, Plain Wallet  | two test extensions, which ask you in a window of the page                           |
| Coinbase Wallet with a passkey | a popup that approves by itself                                                      |
| WalletConnect                  | a phone that approves by itself. Click the code: that is the phone scanning it       |
| Local key                      | an account of the local node, with no prompt. It is not in a build                   |
| Safe                           | the link at the top opens the page inside a Safe. It is the only wallet listed there |

Then sign, pay, pick another wallet, and reload the page.

## What to look at

| File                                 | Shows                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| [`src/ethect.ts`](src/ethect.ts)     | the setup: five sources of wallets in one list, and a connection the page remembers  |
| [`src/App.tsx`](src/App.tsx)         | the account that stays on screen while another wallet is asked                       |
| [`src/Picker.tsx`](src/Picker.tsx)   | the list, or the one wallet around the page, and a way back from each                |
| [`src/Asking.tsx`](src/Asking.tsx)   | what the user has to do: scan, open an app, click once more, or look at their wallet |
| [`src/Account.tsx`](src/Account.tsx) | a signature and a payment, the same for every wallet                                 |
| [`src/errors.ts`](src/errors.ts)     | what went wrong, in words                                                            |
| [`src/localKey.ts`](src/localKey.ts) | a wallet of your own, from a function that answers requests                          |

The page has one line for each of these: what a browser may refuse to store (`Wallets.storage`), the
wallet of the last visit (`Connection.remembered`), a way back (`Connection.cancel`), the account to
go on showing (`replaces`), and the name of the wallet on the phone. A first version did it by hand,
in 21 more lines.

## What it weighs

The JavaScript of a build, minified and gzipped. React is in it.

| The page                                | Gzipped  |
| --------------------------------------- | -------- |
| with extensions alone                   | 185.9 kB |
| with every wallet                       | 243.3 kB |
| of which the Safe                       | 4.3 kB   |
| of which Coinbase Wallet with a passkey | 5.8 kB   |
| of which WalletConnect                  | 39.6 kB  |
| of which drawing its code               | 6.2 kB   |

Remove the lines of a wallet from `src/ethect.ts` and `src/Asking.tsx`, and it is no longer in the build.

## The stand-ins

`stand-ins/` plays the wallets that are not in the browser, for `vp run dev` and the tests. You can skip
it, and a build has none of it. It runs beside the page, and approves everything:

- a relay in memory, and the phone, which is [`Wallet.unattended`](stand-ins/server.ts) of
  `@ethect/walletconnect/wallet` over a `TestWallet`
- `TestCoinbase`, behind a popup of this site
- `TestSafe`, behind a page that has the app in a frame

What the page does with them is what it does with the real ones: the same messages, encrypted the same
way, over a real WebSocket, a real popup and a real frame.

## What it leaves out

- **A second tab of the page while the phone is connected.** The tabs of an app share one socket to the
  relay of WalletConnect, and the relay here is a small one for one tab.
- **The logo of WalletConnect and of Coinbase Wallet.** The list has no icon for these two. Put yours
  with `Wallets.map`.
- **Several chains.** The page asks each wallet for one.
- **Signing in to a server.** See [`sign-in`](../sign-in).

## On mainnet

```sh
VITE_REOWN_PROJECT_ID=… VITE_RPC_URL=https://… vp build
```

The project id is made on [dashboard.reown.com](https://dashboard.reown.com). `VITE_RPC_URL` is your
own node, and a public one when you leave it out. In `src/ethect.ts`, `app` is what a wallet shows of
your site: its name, and an icon to add as `public/icon.svg`.

## Tests

```sh
vp test                                # the page in Chromium, with each wallet
```

Chromium is installed once: `bunx playwright install chromium`.
