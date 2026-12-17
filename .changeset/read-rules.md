---
"@ethect/core": minor
---

**A definition says how long its answer holds, and the reader follows it.** `cache` on a definition takes what Effect's `Cache.makeWith` takes, except the lookup, which is the read: `timeToLive` and `capacity`. A program reads as it does without rules.

```ts
import { Abi, Address, Call, Contract, Erc20, Fn } from "@ethect/core";
import { Effect } from "effect";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const MORPHO = Address.makeUnsafe("0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb");

// what never changes says so
export const decimals = Fn.view()("decimals", {
  inputs: [],
  output: Abi.uint8,
  cache: { timeToLive: "Infinity" },
});

// a standard under the program's rules: the same contract, `allowance` kept a minute
export const Token = Contract.rules(Erc20, { allowance: { cache: { timeToLive: "1 minute" } } });

export const program = (me: Address.Address) =>
  Effect.gen(function* () {
    const units = yield* Erc20(USDC).decimals(); // asked once, for good
    const again = yield* Erc20(USDC).decimals(); // from memory: no request
    const spendable = yield* Token(USDC).allowance(me, MORPHO); // at most a minute old
    const now = yield* Token(USDC).allowance(me, MORPHO).pipe(Call.fresh); // asked, and kept in its place
    return { units, again, spendable, now };
  });
```

- No rule, the default: the read goes past the cache, as before. Nothing is kept, and a read is not shared with the same read on its way. At a block hash it is: see below.
- `timeToLive: 0`: not kept, and a read that starts while the same one is on its way waits for its answer. A duration keeps an answer the contract gave, at any block, and no revert. `"Infinity"` holds at every block: the key of such a function has no block. A function `(exit) => …` is given every answer, a revert too (decoded as said below), and says how long it holds; its key keeps the block. A failure of the node is never kept, whatever the rule.
- `capacity`: answers kept per function and per chain, 1,000 by default. Past it, the answer read the longest ago leaves first: Effect's order. `0` keeps nothing in memory, and reads on their way are still shared.
- At a block hash, an answer the contract gave is kept for good, in memory only, for a function with a rule or none, unless its capacity is 0. A function that is off is read past the cache there too. A revert there follows the rule. A hash with `requireCanonical: true` is a key of its own.
- `Fn.rules(fn, { cache })` is the same function with other rules and a memory of its own. `Contract.rules(contract, { name: { cache } })` gives a contract its rules by name: a name it does not have does not compile. Both merge `cache` field by field with the definition's: `{ cache: { capacity: 10 } }` keeps the definition's `timeToLive`, and `{ cache: { timeToLive: 0 } }` keeps nothing. A field given as `undefined`, and `cache: undefined`, are not set: the definition's rule holds, as in `Call.rule` and every option. On a contract whose functions the type does not know, a generic one, `Contract.rules` takes only `{}`.
- `cache` is refused on a function that writes: on `Fn.nonpayable` and `Fn.payable`, in `Fn.rules` and in `Contract.rules`.
- A revert is kept as the node gave it. Each read decodes it with its own function: a contract that declares an error and the bare function share one memory, and each gets the failure it declares. A rule `(exit) => …` is given the revert decoded with the errors of the function it was written on: the definition, the function given to `Fn.rules`, the contract's copy in `Contract.rules`, the function given to `Call.rule`. What it sees, and so what is kept, does not depend on which read asked first.
- `Erc20.decimals`, `symbol` and `name`, and `Erc4626.asset`, ship `"Infinity"`.

The read options gain two keys, each with its piped word:

- `fresh: true`, `Call.fresh`: ask the node even when an answer is kept, and keep the new one in its place for every reader (`Cache.refresh`). A fresh read that fails drops the kept answer: the next read asks the node. Two fresh reads at once ask twice on `Call.direct`; on the batching reader they leave in one wave, where the same call is sent once.
- `cache: false`, `Call.uncached`: ask the node and keep nothing, past the memory of the function: not even shared with the same read on its way.

Past the cache always, with nothing shared: `Call.raw`, a read of the state (`Call.blockNumber` and the others), a read with `gas`, `stateOverride` or `blockOverride`, and a function that is off: every function under `Call.caching(false)`, one under `Call.rule(fn, false)`, as `Call.uncached` is for one read, at a block hash too. A read with `from` is kept, under a key that ends with the sender. The reads ENS makes for itself stay past the cache.

For the program, a layer beside the reader's, on any reader:

```ts
import { Call, Erc20, Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";
import { Effect, Layer } from "effect";

// a store of the program's own: a map here, a key-value store in production
const entries = new Map<string, string>();
const store = Effect.succeed<Call.Store>({
  // a store that does not answer in time is a miss
  get: (key) => Effect.timeout(Effect.sync(() => entries.get(key)), "50 millis"),
  set: (key, value) => Effect.sync(() => void entries.set(key, value)),
});

export const Configured = Layer.mergeAll(
  Transport.layer(mainnet.pipe(Transport.http("https://ethereum-rpc.publicnode.com"))),
  Call.caching({
    capacity: 10_000, // for every function that says none
    shared: true, // one memory per chain, for every transport given with it
    store, // behind the memory, in front of the node
    functions: [Call.rule(Erc20.symbol, { timeToLive: "1 day" }), Call.rule(Erc20.balanceOf, false)],
  }),
);
export const Tests = Call.caching(false); // every read past the cache
```

- `Call.caching(options)` makes its memory when it is called: a layer kept in a constant is one memory however often it is provided, and one made inside a function is a new memory at each call. Inside another `Call.caching`, the inner one holds, whole. Without one, the process has one memory. A memory is held as long as the function's rules object is, and the transport's for a memory of its own.
- `Call.rule(fn, caching | false)` is the program's rule for one function, for every copy a contract makes: `timeToLive`, `capacity`, `shared`, `store: false`; `false` is off. A function it names has a rule: its reads go through its memory, and one on its way is shared. It takes the place of the definition's, field by field. Capacity: the rule, the definition, `Call.caching`, 1,000.
- `shared: false`, a transport given for no chain, or one of a local chain as `anvil`: one memory per transport, and no store.
- A wallet given for no chain, `Eip1193.layer(provider)` or `Eip1193.bare(provider)`, keeps no answer by a rule, of the definition or of the program: its user can move it to another chain, not every wallet says `chainChanged`, and a key holds no chain, so a `decimals` kept for `"Infinity"` or an allowance kept a minute would be served on the next chain at the same address. Its reads on their way are still shared, as under a rule of `0`, and an answer at a block hash is still kept: a hash is of one chain. `Cache.set` on its `Call.cacheOf` keeps nothing. To keep answers through a wallet, give it its chain: `Transport.layer(mainnet.pipe(Transport.eip1193(provider)))`, or a chain of `Transport.chains`; it then keeps as any transport of that chain, wrapped or not. A transport over HTTP or a socket given for no chain keeps, in a memory of its own.
- The store (`Call.Store`: `get(key)`, `set(key, value, timeToLive)`) is asked only for a function whose rule can keep an answer: a duration above 0, `"Infinity"`, or a function. It is asked before the node unless the read is fresh, and written after it for the rule's time when it is above 0. It is the store of the `Call.caching` the lookup runs in, the build of the first read that asked: each build of the layer brings its own, and they share the memory. A `get` that fails, dies or throws when called, or bytes that do not decode, are a miss. A `set` is awaited, and its failure, death or throw ignored. An interruption stays one. Give a store that can hang a timeout (`Effect.timeout`). An answer found there is kept in memory for the rule's whole time. Its keys are `<chain id>:<key>`, and it must expire them by the time it is given. An answer kept only for being at a block hash stays out of it.
- `Call.cacheOf(fn)` is the memory of a function on the chain of the transport in context, as Effect's `Cache`: `Cache.set`, `invalidate`, `invalidateWhen`, `refresh`, `size`, `keys`. Its type says what it holds: `Cache.Cache<string, A, Revert.Unknown | AbiError | F | Transport.Error, Transport | Call.Reader>`. `Cache.get` on it reads what is not kept, and needs the transport and the reader; a revert comes out of it as the node gave it, `Revert.Unknown`, so a `catchTag` of an error the contract declares does not compile on it. Under a rule that keeps nothing, `Cache.set` keeps nothing either. A function with no rule is read past its memory except at a block hash: only its reads at a hash fill it. A function that is off is read past it at every block.
- `Call.keyOf(call, options?)` is the key of a call in that memory: `<block>:<address>:<calldata>`, and `:<from>` with a sender, in lowercase, with no block for a function kept for `"Infinity"`. It needs no transport.

What changes in a program, with no compile error. Each is what a program did before, then what it does now:

- `Erc20.decimals`, `symbol` and `name`, and `Erc4626.asset`. Before: asked at each read. After: asked once per token and chain. `Call.uncached` asks every time, and `Call.caching(false)` keeps nothing. Through a wallet given for no chain, still asked at each read.
- A read of a function with a rule that starts while the same read is on its way. Before: it asked the node again; only the batching reader sent the same call of one wave once. After: it waits for that answer, on every reader. At `latest`, that answer is from the block the first read saw.
- A read at a block hash. Before: asked at each read. After: an answer the contract gave is kept for good, for every function.
- The hex check of an answer shared by two reads. Before: each read checked its own. After: the read that asked checks it, with its own setting, and the other is given the decoded answer.
- A `Call.all` on the batching reader. Before: its calls left by `callMany`, a request of their own. After: the batching reader has no `callMany`, and the calls that are not kept leave with the other reads of the wave, so 20 rows that each read `Call.all([balanceOf(user), decimals(), symbol()])` send one request of 22 calls, then of 20. With a `window` above 0, a `Call.all` now waits for the window. `callMany` stays a member of a reader of your own (`Call.reader`), which `Call.all` uses for the calls it does not find kept.
- The block of a `Call.all`. Before: every call at one block. After: its misses are asked at one block, and an answer taken from memory, or from a read already on its way, can be of an earlier block when the block is a tag that moves. At a number or a hash everything is exact.
- A `Call.all` that holds a read of the state at a tag that moves. Before: every call read once, together. After: the same, and every other call whose key has a block is read as fresh: `Call.all([usdc.balanceOf(me), Call.blockNumber])` gives a balance and the number of the block it was read at. Calls kept for `"Infinity"` are still taken from memory.
- A program that deploys again at one address, a test for instance. Before: each read asked the new contract. After: on one transport, it reads what was kept for the first contract, for a function with a rule. On `anvil`, a local chain, each transport keeps its own answers, so a test that starts its own anvil reads its own contracts. A fork given as its chain, `mainnet` for one, shares the chain's memory: give it `Call.caching(false)`, or `Call.caching({ shared: false })` with a transport per test.

New exports: `Fn.rules`, `Fn.Cache`, `Fn.Rules`, `Fn.RulesOf`, `Fn.Failure`, `Fn.Reading`, `Contract.rules`, `Contract.Rules`, `Call.caching`, `Call.Caching`, `Call.rule`, `Call.Rule`, `Call.FunctionCaching`, `Call.Store`, `Call.cacheOf`, `Call.keyOf`, `Call.fresh`, `Call.uncached`, and the read options `fresh` and `cache`.

Size, rolldown, minified, beside the version before: a program of definitions alone grows 130 B (`abi`, 45.3 kB), and 220 B when it makes a contract (`abi` through `Contract`, 49.7 kB; a transfer on `Transport.bare`, 284.3 kB), and holds no `Cache`. A program that reads grows 4.9 to 5.6 kB (`erc20-read`, 210.8 kB from 205.6): about 3.3 kB of it is the memory, the rest Effect's `Cache` and what it brings. A program without a reader ships none of it (`get-balance` on `Transport.bare`, 162.5 kB, unchanged).
