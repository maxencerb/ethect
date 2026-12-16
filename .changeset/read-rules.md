---
"@ethect/core": minor
---

**A definition says how long its answer holds, and the reader follows it.** `cache` on a definition takes what Effect's `Cache.makeWith` takes, except the lookup, which is the read: `timeToLive` and `capacity`. A program reads as it does without rules.

```ts
import { Abi, Call, Contract, Erc20, Fn } from "@ethect/core";

// what never changes says so
export const decimals = Fn.view()("decimals", {
  inputs: [],
  output: Abi.uint8,
  cache: { timeToLive: "Infinity" },
});

// a standard under the program's rules: the same contract, `allowance` kept a minute
export const Token = Contract.rules(Erc20, { allowance: { cache: { timeToLive: "1 minute" } } });

const units = yield* Erc20(USDC).decimals(); // asked once, for good
const again = yield* Erc20(USDC).decimals(); // from memory: no request
const now = yield* Erc20(USDC).balanceOf(me).pipe(Call.fresh); // asked, and kept in place
```

- `timeToLive: 0`, the default: not kept, and a read that starts while the same one is on its way waits for its answer. A duration keeps an answer the contract gave, at any block, and no revert. `"Infinity"` holds at every block: the key of such a function has no block. A function `(exit) => …` is given every answer, a revert too, and says how long it holds; its key keeps the block. A failure of the node is never kept, whatever the rule.
- `capacity`: answers kept per function and per chain, 1,000 by default. Past it, the answer read the longest ago leaves first: Effect's order. `0` keeps nothing in memory, and reads on their way are still shared.
- At a block hash, an answer the contract gave is kept for good, in memory only, whatever the rule. A revert there follows the rule. A hash with `requireCanonical: true` is a key of its own.
- `Fn.rules(fn, { cache })` is the same function with other rules and a memory of its own. `Contract.rules(contract, { name: { cache } })` gives a contract its rules by name: a name it does not have does not compile.
- `Erc20.decimals`, `symbol` and `name`, and `Erc4626.asset`, ship `"Infinity"`.

The read options gain two keys, each with its piped word:

- `fresh: true`, `Call.fresh`: ask the node even when an answer is kept, and keep the new one in its place for every reader (`Cache.refresh`). A fresh read that fails drops the kept answer: the next read asks the node. Two fresh reads at once ask twice.
- `cache: false`, `Call.uncached`: ask the node and keep nothing, past the memory of the function: not even shared with the same read on its way.

Past the cache always, with nothing shared: `Call.raw`, a read of the state (`Call.blockNumber` and the others), a read with `gas`, `stateOverride` or `blockOverride`. A read with `from` is kept, under a key that ends with the sender. The reads ENS makes for itself stay past the cache.

For the program, a layer beside the reader's, on any reader:

```ts
export const Configured = Layer.mergeAll(
  Transport.layer(mainnet.pipe(Transport.http(url))),
  Call.caching({
    capacity: 10_000, // for every function that says none
    shared: true, // one memory per chain, for every transport given with it
    store, // Effect<Call.Store, E, R>: behind the memory, in front of the node
    functions: [Call.rule(Erc20.symbol, { timeToLive: "1 day" }), Call.rule(Erc20.balanceOf, false)],
  }),
);
export const Tests = Call.caching(false); // nothing kept
```

- `Call.caching(options)` makes its memory when it is called: a layer kept in a constant is one memory however often it is provided, and one made inside a function is a new memory at each call. Inside another `Call.caching`, the inner one holds, whole. Without one, the process has one memory.
- `Call.rule(fn, caching | false)` is the program's rule for one function, for every copy a contract makes: `timeToLive`, `capacity`, `shared`, `store: false`. It takes the place of the definition's. Capacity: the rule, the definition, `Call.caching`, 1,000.
- `shared: false`, or a transport given for no chain: one memory per transport, and no store.
- The store (`Call.Store`: `get(key)`, `set(key, value, timeToLive)`) is asked before the node unless the read is fresh, and written after it for the rule's time when it is above 0. A `get` that fails, or bytes that do not decode, are a miss. A `set` is awaited and its failure ignored. An answer found there is kept in memory for the rule's whole time. Its keys are `<chain id>:<key>`, and it must expire them by the time it is given. An answer kept only for being at a block hash stays out of it.
- `Call.cacheOf(fn)` is the memory of a function on the chain of the transport in context, as Effect's `Cache`: `Cache.set`, `invalidate`, `invalidateWhen`, `refresh`, `size`, `keys`. `Cache.get` on it reads what is not kept, and needs the transport and the reader. Under a rule that keeps nothing, `Cache.set` keeps nothing either.
- `Call.keyOf(call, options?)` is the key of a call in that memory: `<block>:<address>:<calldata>`, and `:<from>` with a sender, in lowercase, with no block for a function kept for `"Infinity"`. It needs no transport.

What changes in a program, with no compile error:

- `Erc20.decimals`, `symbol` and `name`, and `Erc4626.asset`, are asked once per token and chain: `Call.uncached` asks every time, and `Call.caching(false)` keeps nothing.
- A read that starts while the same read is on its way waits for that answer. At `latest`, that answer is from the block the first read saw.
- The batching reader has no `callMany`: the calls of a `Call.all` that are not kept leave with the other reads of the wave, so 20 rows that each read `Call.all([balanceOf(user), decimals(), symbol()])` send one request of 22 calls, then of 20. With a `window` above 0, a `Call.all` now waits for the window. `callMany` stays a member of a reader of your own (`Call.reader`), which `Call.all` uses for the calls it does not find kept.
- A `Call.all` asks its misses at one block. An answer taken from memory, or from a read already on its way, can be of an earlier block when the block is a tag that moves. At a number or a hash everything is exact.
- In a `Call.all` that holds a read of the state at a tag that moves, every other call whose key has a block is read as fresh: `Call.all([usdc.balanceOf(me), Call.blockNumber])` gives a balance and the number of the block it was read at. Calls kept for `"Infinity"` are still taken from memory.
- A program that deploys again at one address, a test for instance, reads what was kept for the first contract: give it `Call.caching(false)`, or `Call.caching({ shared: false })` with a transport per test.

New exports: `Fn.rules`, `Fn.Cache`, `Fn.Rules`, `Fn.RulesOf`, `Fn.Failure`, `Contract.rules`, `Contract.Rules`, `Call.caching`, `Call.Caching`, `Call.rule`, `Call.Rule`, `Call.FunctionCaching`, `Call.Store`, `Call.cacheOf`, `Call.keyOf`, `Call.fresh`, `Call.uncached`, and the read options `fresh` and `cache`.

Size, rolldown, minified: a program of definitions alone grows 110 B (`abi`, 45.3 kB) and holds no `Cache`. A program that reads grows 4.7 to 5.5 kB (`erc20-read`, 210.5 kB): Effect's `Cache` and the memory. A program without a reader ships none of it.
