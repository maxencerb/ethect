# sign-in

Sign in with a wallet, and keep a list of addresses on a server. One page in React, and its server
with Effect's own HTTP and one SQLite file.

```sh
vp install
cd examples/sign-in && vp run dev
```

You need [Foundry](https://getfoundry.sh). `dev` builds the library, then starts a local chain, the
page with two test wallets, and the server inside Vite.

Sign in, then click "next account" at the bottom of the page: the list goes, since it is the one of
another account. Click it again and the list is back, without signing. A reload and a second tab find
you signed in.

## What to look at

| File                                         | Shows                                                                  |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| [`src/session.ts`](src/session.ts)           | one prompt or two to sign in, and what the page asks of the server     |
| [`src/App.tsx`](src/App.tsx)                 | the wallets, then a wallet that has not signed, then the list          |
| [`src/ethect.ts`](src/ethect.ts)             | the setup of a page that only signs: it needs no node                  |
| [`src/server/api.ts`](src/server/api.ts)     | the nonce, the check of a signature, the cookie, a route that needs it |
| [`src/server/Store.ts`](src/server/Store.ts) | nonces, sessions and lists in one file, which a restart keeps          |
| [`src/server/main.ts`](src/server/main.ts)   | the server on mainnet: the page and its API on one port                |

`dev.ts` runs the same API inside Vite, for `vp run dev`. You can skip it.

What the server refuses, each with a test in [`test/server.test.ts`](test/server.test.ts):

- a nonce that was used, or that is ten minutes old
- a message signed for another site, and a request from another site
- a session that was signed out, or that is a day old
- a change to the list of another account than the one signed in: two windows share one cookie, and
  one of them may still show the account before

A key, a smart account and a Safe sign in through the same line. For an account that is a contract,
the server asks its node.

## What it leaves out

- **Contracts of other chains.** A smart account signs in if it is on the chain the server reads.
- **The inside of Safe{Wallet}.** There, the page is in a frame of another site, and a browser gives
  it no `SameSite=Lax` cookie. Over https, `sameSite: "none"` and `partitioned: true` bring it back.
- **A limit on how often a visitor asks.** Effect has one: `HttpMiddleware.rateLimit`.
- **A secret in the database.** Whoever reads its file has every open session. It is in a folder that
  the user of the server alone can open: keep its backups as you keep a key.
- **Several machines.** Two processes on one machine can share the file: a nonce still opens one
  session. For more, put the three tables in a database they share. `NoncesInSql` works on Postgres
  as it is, and the other two each have a word that only SQLite knows.
- **Signing out everywhere.** "Sign out" ends the session of this browser. The others last their day.

## On mainnet

```sh
vp build
SITE_URL=https://app.example.com RPC_URL=https://… node src/server/main.ts
```

`SITE_URL` is the address the user sees: the server refuses a message for any other one. `PORT` is
3000 and `DATABASE` is `data/sign-in.db` when you leave them out.

## Tests

```sh
vp test                                # the server by its requests, then the page in Chromium
```

Chromium is installed once: `bunx playwright install chromium`.
