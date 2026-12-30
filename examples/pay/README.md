# pay

Pay somebody in USDC, and see where the payment is. One page, whose interface is made with
`effect/ui`, the interface library of Effect 4.2. It is marked experimental: its API may still change.
The wallet is one of its components, `WalletButton` of `@ethect/ui`.

```sh
vp install
cd examples/pay && vp run dev
```

You need [Foundry](https://getfoundry.sh). `vp install` builds the library. `dev` builds it again
when it has changed, then starts a local chain with USDC on it and the page, with two test wallets
that hold 10,000 USDC each. Nothing you do there leaves your machine.

## What to look at

| File                         | Shows                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------- |
| [`src/main.ts`](src/main.ts) | the page is a layer: the chain, the wallets and the signer are provided to it as services |
| [`src/usdc.ts`](src/usdc.ts) | a payment in three effects, a balance, each failure in words                              |
| [`src/kept.ts`](src/kept.ts) | a payment kept from before the wallet is asked until its outcome, for a reload            |
| [`src/Pay.ts`](src/Pay.ts)   | the page: what happened, what it changes, and what is shown                               |

Nothing stands between the page and the chain: no runtime, no hook, no copy to keep up to date.

| On the chain or in the wallet   | In the page                                       |
| ------------------------------- | ------------------------------------------------- |
| a wallet connects, or leaves    | an event of `WalletButton`, which gives a message |
| what changes, such as a balance | a query, read every 5 seconds and after a payment |
| an effect, such as `Tx.submit`  | a command, which ends with a message              |
| a failure, such as `TxReverted` | a message like the others, with its words         |
| a service, such as `Transport`  | a layer under the page                            |
| data, such as a pending payment | a schema: `Tx.Pending`                            |

Four parts of `effect/ui/kit` do what a page often forgets:

- `Form` puts the focus on the first field that is wrong.
- `Field` ties a label and an error to their input, for a screen reader.
- `Input` shows what the page holds, and nothing else.
- `Button` keeps the focus while the payment is on its way, and cannot be pressed.

They bring no style: [`src/style.css`](src/style.css) is all of it, in light and in dark. The wallet
button has its own, `@ethect/ui/styles.css`, and a `theme` that gives it the colours of the page.

## What it leaves out

- One payment at a time for a browser, in all its tabs. When a page is closed before the wallet
  answers, the next visit asks the person to look at the activity of their wallet.
- A payment has no name here. Where it has one, an order or an invoice,
  [`Tx.sendOnce`](https://ethect.dev/reference/tx/send-once/) does all that `src/kept.ts` does.
- Only the first account of a wallet is used.

## On mainnet

```sh
MAINNET_RPC_URL=https://… vp dev       # the page, on a local fork of mainnet
VITE_RPC_URL=https://… vp build        # the page for mainnet, through your node
```

A URL given to the build is in the page: anyone can read it. Restrict its key to your site.

## Tests

```sh
vp test
```

[`test/update.test.ts`](test/update.test.ts) needs no browser and no chain: it says what happened,
and reads the page and the commands it runs. [`test/pay.test.ts`](test/pay.test.ts) does what a person
does, in a headless Chromium, on a local chain.

Chromium is installed once: `bunx playwright install chromium`.
