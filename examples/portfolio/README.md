# Portfolio

What several accounts hold on Ethereum, Base and OP Mainnet, found by address or by ENS name. The
page is whole in the HTML the server sends, and the browser goes on from there.

```sh
vp install
vp run dev
```

`dev` starts a local node for each chain, with tokens and names of their own, and the page over
them. It needs [Foundry](https://getfoundry.sh). Try `alice.eth, bob.eth, nobody.eth`.

## What it does

- **One call per chain**, whatever the number of accounts and tokens, and one more for the names.
- **What does not answer is said.** A chain that is down, a token that reverts, a name with no
  address, prices that cannot be had: each has its message, and the rest is shown.
- **The browser asks no symbol and no decimals again.** The server sends what it read beside the
  page. Balances are read again every fifteen seconds.
- **A token without decimals** is shown in units, and has no value.

## The files

| File                                                                   | Holds                                                  |
| ---------------------------------------------------------------------- | ------------------------------------------------------ |
| [`src/settings.ts`](src/settings.ts)                                   | the chains, their nodes, and the tokens to look for    |
| [`src/portfolio.ts`](src/portfolio.ts)                                 | the reads: accounts, then every chain at once          |
| [`src/prices.ts`](src/prices.ts)                                       | the prices, and the fake API that gives them           |
| [`src/page.ts`](src/page.ts)                                           | what the page shows, and what the server sends with it |
| [`src/server.tsx`](src/server.tsx), [`src/client.tsx`](src/client.tsx) | the two sides that render [`src/App.tsx`](src/App.tsx) |
| [`dev/`](dev), [`contracts/`](contracts)                               | the local chains. Nothing of them is in the build      |

## On the real chains

```sh
vp run build
vp run start
```

It reads public nodes. Give yours with `SETTINGS`, a JSON of the shape of
[`src/settings.ts`](src/settings.ts): the browser reads the same nodes, so a URL there is public.
The prices are made up: put the address of a real service in `prices`.

## Tests

```sh
vp test                                # local chains, then the page in Chromium
MAINNET_RPC_URL=https://… vp test      # also reads Ethereum
```

The page is tested in a browser when Playwright has one: `vpx playwright install chromium`.
