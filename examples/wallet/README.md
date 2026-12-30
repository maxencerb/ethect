# wallet

A small wallet with a key of its own, that apps connect to over WalletConnect, in React. With it, the
smallest app that shows a link and asks for a payment.

**It is a wallet to learn from, not one to put money in.** Its key is kept in the browser, under a
password: there is no copy of it, and a script that gets into the page can take it.

```sh
vp install
cd examples/wallet && vp run dev
```

You need [Foundry](https://getfoundry.sh). `dev` starts a local chain, a relay, the wallet on
`localhost:5173` and a flower shop on `localhost:5174`. Make the wallet, take the test ether, then copy
the link of the shop into the wallet. Nothing you do there leaves your machine. The pages work on this
machine alone, also with `--host`: a browser makes no key on a page that comes over plain http from another.

## What to look at

| File                                   | Shows                                                                                      |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| [`src/ethect.ts`](src/ethect.ts)       | the whole setup: the chains, the relay, the key that signs                                 |
| [`src/key.ts`](src/key.ts)             | a key made on the first visit, kept as a keystore, opened with a password                  |
| [`src/questions.ts`](src/questions.ts) | what apps ask, one question at a time, and what is refused with no question                |
| [`src/calls.ts`](src/calls.ts)         | a transaction in words, from a run of it on the node, with the fee that is then signed     |
| [`src/typedData.ts`](src/typedData.ts) | permits, which give tokens away with a signature, in the same words as an approval         |
| [`src/words.ts`](src/words.ts)         | a text, a sign-in and the site it is for, and a new connection                             |
| [`src/activity.ts`](src/activity.ts)   | what the wallet did, written before it does it, so that a restart cannot hide a payment    |
| [`src/Home.tsx`](src/Home.tsx)         | the page, which says while the relay is away that an answer goes out later                 |
| [`shop/main.ts`](shop/main.ts)         | the app: a link, who is connected, one payment. [`connect`](../connect) is the full picker |

## What a person reads

The largest line says what the wallet found out, and never what the app says of itself.

- It names what leaves the account, and who may take what later: `Let 0x9965…A4dc take all your USDC`.
- When the node cannot say it all, the line says so, and the button is `Send anyway`.
- When the account holds less ether than the calls take, there is no button to accept.
- The name of the app is further down, in quotes and cut short. A text it wrote is in a box of its own.
- The buttons do nothing for the first 0.7 seconds, so that a click meant for the question before does
  not answer this one.

## What it leaves out

- Another copy of the key: no phrase to write down, and no export. Forget the password, and it is lost.
- A payment of your own. The wallet only answers apps.
- Several calls in one transaction. They are sent one by one, and an app that needs all or nothing is
  refused.
- `eth_signTransaction`: apps are told that the wallet does not have it.
- A relay for transactions, in place of your node. What it has not shown to the node is not in the count of the
  account, so two tabs that send through it can take the same nonce, and one payment is lost.
- A question is worked out once. If the chain moves while you read it, the words do not follow.
- The code to scan of the shop. [`connect`](../connect) draws one.

## For mainnet and Base

```sh
VITE_REOWN_PROJECT_ID=… VITE_RPC_URL=https://… VITE_BASE_RPC_URL=https://… vp build
```

This builds the wallet alone. It is then on the relay of Reown, where the apps people use are, with a
project id from their dashboard. What is given to the build is in the page: anyone can read it. Restrict
the id and the keys of your nodes to your site.

[`public/_headers`](public/_headers) keeps other sites from showing the wallet inside their page, where
a click could be one on "Send". Cloudflare and Netlify read it: elsewhere, send that header yourself.

## Tests

```sh
vp test                                # both pages, each in a browser of its own
```

They close the wallet in the middle of a request, cut the relay and the node, open two tabs, and send
what an app would send to fool a person.

Chromium is installed once: `bunx playwright install chromium`.
