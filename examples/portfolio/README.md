# portfolio

What several accounts hold on Ethereum, Base and OP Mainnet, found by address or by ENS name. React,
rendered on a server: the page is whole in the HTML, and the browser asks the server again as time
goes by. Where the nodes are is known to the server alone.

```sh
vp install
cd examples/portfolio && vp run dev
```

You need [Foundry](https://getfoundry.sh). `vp install` builds the library. `dev` builds it again
when it has changed, then starts a local node for each chain, with tokens and names of their own,
and the page. Try `alice.eth, bob.eth, nobody.eth`.

## What to look at

| File                                   | Shows                                                                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------- |
| [`src/portfolio.ts`](src/portfolio.ts) | every account, token and chain read at once, in one call per chain                       |
| [`src/server.tsx`](src/server.tsx)     | a page rendered with what was read, the same as JSON, and nodes shared by all visitors   |
| [`src/client.tsx`](src/client.tsx)     | the browser that goes on from what came with the page, and says when it is old           |
| [`src/ethect.ts`](src/ethect.ts)       | the setup, for several chains and for names                                              |
| [`src/settings.ts`](src/settings.ts)   | the chains, their nodes, and the tokens to look for                                      |
| [`src/App.tsx`](src/App.tsx)           | what does not answer is said, a chain, a token, a name or the prices, and the rest shown |

## What it leaves out

- Only the tokens of `src/settings.ts` are looked for: a node does not say what an account holds.
- Prices come from a service of yours, by the chain and the address of a token: `prices` in the
  settings. `dev` has made-up ones. Without a service, amounts have no value beside them.
- A name that is kept on a server is found when `src/ethect.ts` names that server: `*.base.eth` is.
- Nothing limits how often a visitor asks, and each page costs your nodes a few requests. Put a limit
  in front of the server.
- The balances are read again for each visitor, and every fifteen seconds while the page is open.

## On mainnet

```sh
vp run build
SETTINGS='{…}' node server.ts          # without `SETTINGS`: public nodes
```

`SETTINGS` is a JSON of the shape of [`src/settings.ts`](src/settings.ts). Nothing of it is sent to
a browser: a URL may have a key in it, and is redacted in the program too.

[`server.ts`](server.ts) has the headers of the page. Its scripts and styles come from the build alone,
and no other site can show it in a frame. Keep them when another server takes its place.

## Tests

```sh
vp test                                # local chains, then the page in a headless Chromium
MAINNET_RPC_URL=https://… vp test      # and a real name on Ethereum
```

Chromium is installed once: `bunx playwright install chromium`.
