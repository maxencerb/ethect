# ethect

A [viem](https://viem.sh) replacement built on [Effect](https://effect.website) v4: contracts,
calls, transactions, events and wallets, with errors as values, transports as layers, and
every JSON-RPC method as a typed function.

| Package                         | What it is                                                                                                                         |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| [`@ethect/core`](packages/core) | Contracts, calls, transactions, events and wallets, on typed JSON-RPC methods and the HTTP, WebSocket, IPC and EIP-1193 transports |

## Development

This is a [Vite+](https://viteplus.dev) monorepo on bun workspaces. The tests start local
[anvil](https://getfoundry.sh) nodes, so Foundry must be installed.

```bash
vp install       # install dependencies
vp check         # format, lint and type check
vp run -r test   # run every package's tests
vp run -r build  # build every package, then the documentation site
vp run ready     # all of the above, then the documentation's snippet and coverage gates
vp run dev       # serve the documentation site
```

The documentation site is in [`apps/docs`](apps/docs): its README says how pages are written
and checked.
