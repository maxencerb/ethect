# weth

Wrap ether, unwrap it, and see both balances follow the chain. One page, TypeScript, no framework.

```sh
bun install
vp run @ethect/core#build   # once: the examples use the built package
cd examples/weth && vp dev
```

`vp dev` starts a local chain with [Foundry](https://getfoundry.sh)'s anvil, puts WETH on it, and
gives the page two test wallets with 10,000 ether each. Nothing you do there leaves your machine.

| File                | Holds                                                      |
| ------------------- | ---------------------------------------------------------- |
| `src/chain.ts`      | the chain, and the node the page reads from                |
| `src/ethect.ts`     | the app: the node, the wallets, the connection, the signer |
| `src/weth.ts`       | the contract, the balances, wrap and unwrap                |
| `src/amounts.ts`    | wei to text, and what a person typed to wei                |
| `src/main.ts`       | the page                                                   |
| `test/weth.test.ts` | what a person does, in a real browser                      |

## Your own node

```sh
VITE_RPC_URL=https://… vp build                # the page, on mainnet, through your node
MAINNET_RPC_URL=https://… vp dev               # the page, on a local fork of mainnet
```

A URL given to the build is in the page: anyone can read it. Restrict its key to your site.

## Tests

`vp test` opens the page in a headless Chromium: `bunx playwright install chromium` once. With
`MAINNET_RPC_URL`, the same tests run against the real WETH on a fork.
