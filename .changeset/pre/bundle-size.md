---
"@ethect/core": minor
---

**Every module has a path of its own.** `Eth`, `Net`, `Web3`, `Txpool`, `Wallet`, `Anvil` and `Evm` are imported from `@ethect/core/rpc/Eth` and the like, and the standard contracts from `@ethect/core/Erc20`, `@ethect/core/Erc721`, `@ethect/core/Erc1155` and `@ethect/core/Erc4626`. A path gives the module its entry point exports. esbuild keeps every definition of a namespace a program takes from an entry point, and what the program reads of a module taken from its own path: the `Eth.getBalance` program of the docs is 168.0 kB minified with every module imported by path, against 183.9 kB with `Eth` taken from `@ethect/core/rpc`.

The package imports Effect module by module. Its modules are written `import { Effect, Schema } from "effect"`, and the build now writes each name as `import * as Effect from "effect/Effect"`. esbuild made an object of each namespace taken from the `effect` barrel, with every export of its module in it: a program bundled with esbuild is 245 to 334 kB smaller, minified. `keccak256` alone was 326.4 kB, and is 81.4 kB as the docs write it, 6.5 kB imported by path. rolldown gives the same bytes as before. Node loads fewer modules: `@ethect/core/chains` 36 instead of 269, in 8 ms instead of 71, `@ethect/core/Address` 152 instead of 263, `@ethect/core/rpc` 244 instead of 340, `@ethect/core` 472 instead of 544.

`Block.watch` shares its stream without `Stream.share`, whose `PubSub` every program that waits for a transaction shipped: sending a transaction and waiting for its receipt is 20.8 kB smaller, minified. It behaves as before: one poller or subscription per transport, started by the first watcher and stopped by the last, the latest block given at once to a watcher who joins, and every block after it to each.
