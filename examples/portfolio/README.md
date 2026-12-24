# portfolio

What several accounts hold on Ethereum, Base and OP Mainnet, found by address or by ENS name. React,
rendered on a server: the page is whole in the HTML, and the browser goes on from there.

```sh
vp install
cd examples/portfolio && vp run dev
```

You need [Foundry](https://getfoundry.sh). `dev` builds the library, then starts a local node for each
chain, with tokens and names of their own, and the page. Try `alice.eth, bob.eth, nobody.eth`.

## What to look at

| File                                   | Shows                                                                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------- |
| [`src/portfolio.ts`](src/portfolio.ts) | every account, token and chain read at once, in one call per chain                       |
| [`src/server.tsx`](src/server.tsx)     | a page rendered with what was read, and sent with it                                     |
| [`src/client.tsx`](src/client.tsx)     | the browser that goes on: it asks no symbol and no decimals again                        |
| [`src/ethect.ts`](src/ethect.ts)       | the setup, for several chains, the same on both sides                                    |
| [`src/settings.ts`](src/settings.ts)   | the chains, their nodes, and the tokens to look for                                      |
| [`src/App.tsx`](src/App.tsx)           | what does not answer is said, a chain, a token, a name or the prices, and the rest shown |

## What it leaves out

- Only the tokens of `src/settings.ts` are looked for: a node does not say what an account holds.
- The prices are made up, in `src/prices.ts`. Put the address of a real service in the settings.
- A balance is read again for each visitor, and every fifteen seconds in the browser.

## On mainnet

```sh
vp run build
SETTINGS='{…}' node server.ts          # without `SETTINGS`: public nodes
```

`SETTINGS` is a JSON of the shape of [`src/settings.ts`](src/settings.ts). The browser reads the same
nodes as the server: a URL there is public.

## Tests

```sh
vp test                                # local chains, then the page in a headless Chromium
MAINNET_RPC_URL=https://… vp test      # and a real name on Ethereum
```

Chromium is installed once: `bunx playwright install chromium`.
