# treasury

Pays a list of people from a Safe, in one transaction. An owner pastes the list in the app, inside
Safe{Wallet}. The page then says where each payment run stands, to every owner who opens it. In a tab
of its own, a wallet of the browser pays the list instead. React, with no other library than ethect
and Effect.

```sh
vp install
cd examples/treasury && vp run dev
```

You need [Foundry](https://getfoundry.sh). `vp install` builds the library. `dev` builds it again
when it has changed, then starts a local chain, the page, and two Safes with a page that plays
Safe{Wallet} around the app. It prints where they are:

| Open              | It is                                                                       |
| ----------------- | --------------------------------------------------------------------------- |
| the Safe of three | olivia.eth, omar.eth and oscar.eth, two of whom sign. You propose as Olivia |
| the Safe of one   | olivia.eth alone: what she signs is paid at once                            |
| the page itself   | a tab, with one test wallet that batches and one that does not              |

Paste this, sign, then sign as another owner and execute, with the buttons on the left:

```txt
ada.eth, 1250.50, Invoice 12
grace.eth, 0.2 ETH, Travel
```

## What to look at

| File                                 | Shows                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------ |
| [`src/ethect.ts`](src/ethect.ts)     | the setup: the Safe around the page, connected with no click, then the other wallets |
| [`src/runs.ts`](src/runs.ts)         | one transaction for the list, and what waits for the owners read from their queue    |
| [`src/RunCard.tsx`](src/RunCard.tsx) | who signed, who still has to, and how a run ended, in words                          |
| [`src/list.ts`](src/list.ts)         | a pasted list, and what is wrong with each line                                      |
| [`src/payments.ts`](src/payments.ts) | the calls of a list, with its notes, and the list read back from them                |
| [`src/sending.ts`](src/sending.ts)   | a list paid from a tab, in one signature or in many, over a reload and two tabs      |

## Where the runs are kept

In the queue of the Safe, and nowhere else. When an owner signs, Safe{Wallet} gives the transaction to
Safe's service, which every owner reads. So `Safe.waiting` finds the runs there, and the page shows
those that have its own address as the app that asked. It has no server, a reload loses nothing that
waits, and the next owner sees the same.

| Instead                  | Why not                                                       |
| ------------------------ | ------------------------------------------------------------- |
| the storage of a browser | the next owner has another one, and a frame may be given none |
| a server of your own     | one more thing to run, that can disagree with the Safe        |
| the chain                | a transaction that waits for a signature is not on it         |

- **What ended is not in the queue.** A run that is paid or refused while the page is open says so.
  Once it is loaded again, that run is gone from it. The page says where it is: in Safe{Wallet}, under
  Transactions.
- **Any owner can write that this page asked.** A transaction that does more than its payments, such as
  ether beside the notes or a refund of the gas, is not shown here. It is in Safe{Wallet}, where the
  owners sign: read it there, line by line.
- **The service is Safe's.** A page needs no key. It is asked for the queue when the page opens, when
  you come back to it, and each minute you look at it, and four times a minute for each run that
  waits. On 24 December 2026 it took 5,000 questions of one visitor in five and a half days: some
  twenty hours with one run on the screen. When it is away, the page says so.
- **What you propose is followed through Safe{Wallet}**, the page around, which has no such limit.
- **The notes are public.** They are in a last call of the transaction, to an address nobody has, as
  Safe has no field for them. It costs some gas, and anyone can read them for ever. Leave them empty
  and there is no such call.
- **In a tab**, there is no queue. The list is kept in the browser until it is paid, notes included.
  One that the page cannot read stays too, and no other is paid before its user says that they looked.

## What it leaves out

- It pays ether and USDC. A token more is a line of `src/payments.ts`.
- 80 payments at most, which fit in the 16.7 million gas of a transaction whatever they are. Cut a
  longer list, and propose its parts one after the other.
- It does not say what the owners executed in the place of a run, nor whether that was a refusal. The
  page of the owner who proposed it says that it is over at once, and the others ten blocks later.
- A Safe has one window. When it closes without a word, which is what "Add to batch" does, the next
  one opens a minute after it.
- A page cannot know which owner looks at it, so it does not say "you".
- In a tab, whether a wallet sent what it was asked for is lost if you leave while its window is open.
  The page asks you.

## On mainnet

```sh
VITE_RPC_URL=https://… vp build        # the page for mainnet, through your node
```

A URL given to the build is in the page: anyone can read it. Restrict its key to your site.

Serve `dist` over https, then in Safe{Wallet}: **Apps**, **Add custom Safe App**, and your URL.
[`public/_headers`](public/_headers) has the headers the files need, as Cloudflare and Netlify read
them: Safe{Wallet} reads `manifest.json` from another site, and no other site may show the page. The
runs are found by the address of the app: after a move to another domain, the old ones are not shown.

## Tests

```sh
vp test                                # what owners do, in a headless Chromium
```

[`safe/SafeWallet.ts`](safe/SafeWallet.ts) plays Safe{Wallet} and Safe's service, over the `TestSafe`
of the library. Chromium is installed once: `bunx playwright install chromium`.
