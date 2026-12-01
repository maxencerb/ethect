# ethect

A [viem](https://viem.sh) alternative built on [Effect](https://effect.website), with a near
zero-dependency state of mind. The documentation is at [ethect.dev](https://ethect.dev).

| Package                                      | What it is                                                                                                                                      |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@ethect/core`](packages/core)              | The library: contracts, calls, transactions, events and wallets, on typed JSON-RPC methods and the HTTP, WebSocket, IPC and EIP-1193 transports |
| [`apps/docs`](apps/docs)                     | The documentation site. Its README says how pages are written and checked                                                                       |
| [`packages/type-tests`](packages/type-tests) | Fixtures that use the built package as an application does, checked under three type checkers                                                   |

## Development

This is a [Vite+](https://viteplus.dev) monorepo on bun workspaces. The tests start local
[anvil](https://getfoundry.sh) nodes, so Foundry must be installed.

```bash
vp install       # install dependencies
vp check         # format, lint and type check
vp run -r test   # every package's tests: anvil and recorded exchanges, never the network
vp run -r build  # build every package, then the documentation site
vp run ready     # all of the above, then the type checkers and the documentation's gates
vp run dev       # serve the documentation site
```

Two checks are run apart:

- **Three type checkers.** After a build, `vp run typecheck:checkers` checks the package, its
  tests and the fixtures of `packages/type-tests` under TypeScript 7, `bun check` and tsrs.
  Add a fixture there for a type that has to hold for a user on every checker.
- **A real node.** From `packages/core`, `ETHECT_RPC_URL=https://… vp run test:integration`
  makes about forty read-only calls to the node you name. Without the variable it is skipped.
  `ETHECT_WS_URL` adds a subscription, and `ETHECT_RPC_PAUSE=500` slows it for a rate-limited
  endpoint. An answer that does not decode is a defect: record it under
  `packages/core/test/fixtures/clients/`, so that the tests keep it fixed without the network.

## License

[MIT](LICENSE)
