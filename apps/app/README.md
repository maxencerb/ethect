# connect.ethect.dev

The wallet button online, with every kind of wallet: an extension, a phone, a passkey and a Safe. The page
is made with `effect/ui`, drawn on a server, and served by a Cloudflare Worker.

```sh
vp install
cd apps/app && vp run dev
```

You need [Foundry](https://getfoundry.sh). `dev` builds the library, then starts two local chains, and
someone to play each wallet. No account, no phone and no project id is needed.
[`connect`](../../examples/connect) says who answers for which wallet.

## What to look at

| File                                 | Shows                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| [`src/wallets.ts`](src/wallets.ts)   | the setup: every kind of wallet in one list, names of ENS, a connection that is remembered |
| [`src/App.ts`](src/App.ts)           | the page: the button in its header, and what it tells the page of the wallet               |
| [`src/networks.ts`](src/networks.ts) | four networks, said once: for the button, the actions and the policy of the page           |
| [`src/programs`](src/programs)       | what the page does with a wallet. Each file is the code that the page shows                |
| [`src/actions.ts`](src/actions.ts)   | what the page says before and after. [`src/words.ts`](src/words.ts) has what can go wrong  |
| [`src/server.ts`](src/server.ts)     | a page drawn from two cookies, and a strict Content-Security-Policy                        |
| [`src/client.ts`](src/client.ts)     | the browser, which takes over what the server drew                                         |
| [`index.html`](index.html)           | how a press is kept that comes before the script has run                                   |
| [`src/look.ts`](src/look.ts)         | "Make it yours": a look, its CSS, and the code that gives it                               |
| [`src/scene.css`](src/scene.css)     | what moves at the top, with no script. It stands still for who asks for less motion        |
| [`src/worker.ts`](src/worker.ts)     | the same server in a Worker. [`cloudflare.config.ts`](cloudflare.config.ts) has its domain |

The server keeps nothing, and logs nothing. The account of the last visit is in a cookie of the browser.

## What it weighs

|                               | Minified | Gzipped |
| ----------------------------- | -------- | ------- |
| The script, with every wallet | 1,080 kB | 388 kB  |
| The styles                    | 44 kB    | 11 kB   |
| The landscape                 | 21 kB    | 5 kB    |
| Three fonts                   | 65 kB    | 64 kB   |

`effect` is 48 % of the script, `@ethect/core` 27 %, and `@ethect/ui`, which is the button, 9 %.

## What it leaves out

- **An answer at once.** The page is there after 0.25 s, and its script has run after 0.6 s on a computer,
  0.9 s on a phone, and 3 s on a slow one. A press that comes before is answered then. Of two boxes of
  "What it shows" that are changed before, the page takes the last in the row.
- **Names that a server gives**, as those of `base.eth`. The page asks no server that a name chooses, so
  it shows the address.
- **Signing in.** The page checks a signature for its visitor. A server cannot believe a page, so it does
  the same check itself, as in [`src/programs/server.ts`](src/programs/server.ts), which this page only
  shows. The example [`sign-in`](../../examples/sign-in) has the session too.

## Online

Cloudflare builds the page and puts it on [connect.ethect.dev](https://connect.ethect.dev) each time a
pull request that touches it, or a package it uses, is merged into `main`. By hand:

```sh
VITE_REOWN_PROJECT_ID=… vp build         # the Worker and its files, in .cloudflare/output
vp preview                               # the same, in the runtime of Workers
VITE_REOWN_PROJECT_ID=… bun run deploy   # builds again, then puts it online
```

The project id is made on [dashboard.reown.com](https://dashboard.reown.com). Without one the page works,
and says that WalletConnect is not set up. A site of yours has its own domain in `cloudflare.config.ts`,
its name in `src/wallets.ts` and in [`public/manifest.json`](public/manifest.json), which Safe{Wallet}
reads.

## Tests

```sh
vp test                                  # each wallet, who signed, and the built Worker, in Chromium
```

Chromium is installed once: `bunx playwright install chromium`.
