# bridge

Ether and tokens from Ethereum to Base, and back. A withdrawal takes a week and three transactions
on two chains: the page says what comes next, when, what it costs and on which chain. React, with no
other library than ethect and Effect. The wallet is one tag, `<ethect-wallet>`.

```sh
vp install
cd examples/bridge && vp run dev
```

You need [Foundry](https://getfoundry.sh). `dev` builds the library when it has changed, then starts
two local chains with the real contracts of the bridge of Base, and the page with two test wallets.
No network is needed. Five buttons at the bottom of the page do what a week does:

| Button                          | Does                                                                      |
| ------------------------------- | ------------------------------------------------------------------------- |
| An hour, a day, five days later | moves the clock of both chains, and does what was due in that time        |
| Refuse the claims               | what Ethereum was told of the L2 is refused: a proof has to be made again |
| Pause, or open again            | the bridge lets nothing out, as its guardian can decide                   |

`Plain Wallet` does not know the L2: the page has it added. Once a wallet is connected, a button says on
which of the two chains it is, and takes it to the other.

## What to look at

| File                                   | Shows                                                                                     |
| -------------------------------------- | ----------------------------------------------------------------------------------------- |
| [`src/follow.ts`](src/follow.ts)       | where a transfer is, from its first transaction until it is out, and the step that is due |
| [`src/bridge.ts`](src/bridge.ts)       | what a transfer costs, why it does not go, and its signatures on the right chain          |
| [`src/find.ts`](src/find.ts)           | a transfer found again on any device, from the hash of its first transaction              |
| [`src/transfers.ts`](src/transfers.ts) | what is kept in the browser, shared by its tabs                                           |
| [`src/ethect.ts`](src/ethect.ts)       | two chains and the wallet button in one setup                                             |
| [`src/App.tsx`](src/App.tsx)           | the tag, whose events give the page its account                                           |
| [`src/errors.ts`](src/errors.ts)       | each failure, in words                                                                    |
| [`dev/`](dev)                          | the two chains, what carries things between them, and the clock. No app needs it          |

## What it leaves out

- Only the first transaction is kept before the wallet is asked. A page closed while the wallet has
  a proof open may offer it again for a moment: a second proof costs its fee, and does no harm.
- The times in grey are those of Base in December 2026, in `src/chains.ts`. The dates come from the
  contracts.
- A withdrawal always goes to the account that starts it. The account of a contract is refused: it
  may be nobody's on the other chain.
- USDC goes to Base as USDbC, the token of the bridge. The USDC of Base is moved by Circle.
- The games of the local bridge are ours, in `contracts/DisputeGame.sol`: they last five days, and
  nobody checks what they claim.

## On the real chains

```sh
VITE_ETHEREUM_RPC_URL=https://… VITE_L2_RPC_URL=https://… vp build
```

A build is for Ethereum and Base. A URL given to it is in the page: anyone can read it. Restrict its
key to your site. The node of Base has to answer `eth_getProof` for the blocks of the last days.

## Tests

```sh
vp test    # what a person does, in a headless Chromium, on two chains of its own
```

Chromium is installed once: `bunx playwright install chromium`.
