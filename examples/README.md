# Examples

Apps to read, run, and copy to start your own. Each is a folder with its own README.

| App                                  | Is                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------- |
| [`weth`](./weth)                     | Wrap and unwrap ether. The smallest page, TypeScript with no framework                            |
| [`morpho-deposit`](./morpho-deposit) | Deposit in a Morpho vault, in React. A permit, a batch or an approval, and a reload in the middle |

```sh
bun install
vp run @ethect/core#build
cd examples/weth && vp dev
```

You need [Foundry](https://getfoundry.sh): the apps run on a local chain it starts.

## `devnet`

What the apps share for development and tests. An app never imports it from `src/`: it is a plugin of
its Vite config, and the `test` of its tests. To copy an app out of this repository, remove both.

| Import                            | Gives                                                                                |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| `@ethect/examples-devnet/vite`    | `devnet()`: `vp dev` with a chain, its contracts, and two wallets in the page        |
| `@ethect/examples-devnet/browser` | `appTest(root)`: a `test` whose `app` is the page in Chromium, on a chain of its own |
| `@ethect/examples-devnet`         | `Devnet.layer()`, for a test with no page, and the `Addresses` of the contracts      |

The contracts of `devnet/contracts` stand in for WETH, USDC, USDT and Morpho. They have the ABI of the
real ones and are put at their mainnet addresses, so an app has one set of addresses. After a change
of a source: `vpx examples/devnet/scripts/bytecode.ts`.
