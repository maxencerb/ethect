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

## Continuous integration

[`ci.yml`](.github/workflows/ci.yml) runs what `vp run ready` runs on every pull request and
on every push to `main`, in three jobs side by side: the tests in two halves, against the anvil
they are written for, and the check, the build, the type checkers and the docs gates.

## Releasing

Versions and the changelog come from [changesets](https://github.com/changesets/changesets),
and [`release.yml`](.github/workflows/release.yml) publishes.

1. A pull request that changes what a user of `@ethect/core` gets adds a changeset:
   `vp run changeset`.
2. On `main`, the workflow opens or updates the pull request "chore(release): version
   packages", which holds the new version and the changelog.
3. Merging that pull request publishes: the checks of CI again, `bun pm pack`, `npm publish`
   of the tarball, then the tag and the GitHub release.

Publishing uses npm's trusted publishing, so no token is stored anywhere. It needs the trusted
publisher of `@ethect/core` to be set once on npmjs.com: the repository `maxencerb/ethect` and
the workflow `release.yml`. Nothing is published while the version is `0.0.0`.

The versions are alphas for now, such as `0.1.0-alpha.0`, published under the `alpha` tag of
npm: `.changeset/pre.json` holds that mode, and `vp exec changeset pre exit` ends it.

## License

[MIT](LICENSE)
