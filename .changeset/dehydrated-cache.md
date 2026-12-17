---
"@ethect/core": minor
---

**A server sends what its reads keep, and a browser's reads take it: the same program runs on both, and the browser asks the node only for what the server did not send.**

```ts
import { Address, Call, Contract, Erc20 } from "@ethect/core";
import { Effect } from "effect";

const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const MORPHO = Address.makeUnsafe("0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb");

// the page's token: `allowance` kept a minute, `symbol` and `decimals` for good by the standard
const Token = Contract.rules(Erc20, { allowance: { cache: { timeToLive: "1 minute" } } });

export const card = (me: Address.Address) =>
  Effect.gen(function* () {
    const token = Token(USDC);
    const [ticker, units, spendable, balance] = yield* Call.all([
      token.symbol(),
      token.decimals(),
      token.allowance(me, MORPHO),
      token.balanceOf(me),
    ]);
    return `${balance} ${ticker} at ${units}, ${spendable} to spend`;
  });

// on the server, for one visitor: what their render read, and nothing another request read
export const render = (me: Address.Address) =>
  Effect.gen(function* () {
    const [cache, html] = yield* card(me).pipe(Call.recorded);
    return JSON.stringify({ html, cache });
  });

// what every visitor may see, at build time or once per process: the tokens' metadata, under
// memories of its own, so it sends what these three reads kept, whatever the process read before
export const metadata = Effect.gen(function* () {
  yield* Call.all([Erc20(USDC).symbol(), Erc20(USDC).name(), Erc20(USDC).decimals()]);
  return yield* Call.dehydrate;
}).pipe(Effect.provide(Call.caching({})));

// in the browser: taken before the first read; `balanceOf` has no rule, and is the one call asked
export const browser = (sent: string, me: Address.Address) =>
  Effect.gen(function* () {
    const { cache } = JSON.parse(sent) as { readonly cache: Call.Dehydrated };
    yield* Call.hydrate(cache);
    return yield* card(me);
  });
```

`Call.recorded` is for one visitor's render: what its own reads got. `Call.dehydrate` is for what every visitor may see: it sends everything the memories hold, and on a server without a `Call.caching` of the request's own those are the process's, every visitor's allowance read in the last minute among them. In the same way, a server that hydrates serves those entries to every request that reads their keys.

- `Call.dehydrate`, an `Effect<Call.Dehydrated>`: every answer the memories of the program keep by a rule, on every chain, the standard's (`Erc20.decimals`, `symbol`, `name`) and the program's. It needs no service and sends no request: it reads the memories of the `Call.caching` in context, else the process's. It never fails, and never dies for a value.
- `Call.recorded(effect)`: runs the effect, and gives `[dehydrated, result]`: what its reads asked for and is still kept at its end, kept, joined or asked, at a block hash too. A read is noted when it is planned, once by memory and key; only an answer still kept at the end is sent, so a read that failed gives nothing. Nothing another fiber read; the reads of its children and inside `Call.all` count. Nested, the outer has what the inner recorded. A failure of the effect is its failure. One signature: `effect.pipe(Call.recorded)` is typed.
- `Call.hydrate(dehydrated)`, an `Effect<void>`: takes it into the memories of the program. Run it before the first read, under the same `Call.caching` as the reads, or under none. It cannot fail. Run again, it merges: the later entry of a key wins.
- `Call.Dehydrated`: `{ readonly [key: string]: { answer: string; until?: number } }`. The key is the one a store has, `<chain id>:<key of the read>`. `answer` is the value encoded back, as hex, so a bigint never travels: the bytes the contract answered, except through an `Abi.oneOf` read by a type that is not its first. `until` is when the answer ends, in the milliseconds of the program's clock, absent for never. `JSON.stringify` takes it as it is, a `.json` file imports as it, and two merge with a spread. On mainnet, the 60 answers of the symbol, name and decimals of 20 well-known tokens are 13.4 kB of JSON, 1.2 kB gzipped (13,401 and 1,182 bytes, printed by the bench's `rules.bench.ts`).

What `Call.hydrate` does with what it is given:

- An entry whose key a memory of its chain already holds, unexpired, or is reading, is removed, whether this call gave it or an earlier one: the next read of that key asks for it as it would have, and an older entry whose key became held since leaves at the next call. Where there is no `WeakRef` this is not known, and such an entry waits for the next lookup of its key.
- The entries it holds from an earlier call that have ended are removed.
- A value that is no object (`null`, a number, a string) gives nothing: `Call.hydrate(JSON.parse(text))` compiles with `any`.
- Nothing else is checked when it is given.

What a read does with a hydrated entry:

- The first read of its key whose lookup runs takes the entry out, before the store and the node. It is served when it has time left on the program's clock and its bytes decode with the function that read it. Otherwise the entry is dropped and the node is asked: one that has ended, that is not the shape of an entry, or whose bytes do not decode. The read does not fail for it.
- Served, it is kept as the program's rule keeps that answer from now, and never past its `until`: the earlier of the two. A shorter rule wins, so a browser whose clock is behind the server's keeps an answer no longer than its own rule says; a rule that keeps nothing for that value serves it once; at a block hash, where the rule is for good, `until` decides.
- A fresh read (`Call.fresh`) drops the entry and asks the node.
- A read whose lookup does not run leaves the entry where it is: `Call.uncached`, `Call.caching(false)`, `Call.rule(fn, false)`.
- An answer served from what was hydrated is never written to a store.

Left out of both, with the reason:

- A read on its way: it has no answer yet.
- A kept revert: what travels is an answer a contract gave, and a revert is decoded by each read with its own errors.
- A memory not shared by chain: `Call.caching({ shared: false })`, a transport given for no chain, a wallet given for no chain. Its keys hold no chain, so a browser could not tell which chain an answer is of. Nor the memory of a local chain as `anvil`: its id names every node started under it. These memories never take an entry either.
- `Fn.firstOf`: its key is its first function's, and its answer can be another's. It never takes an entry either.
- A value that does not come back the same: each answer is encoded back, and sent only when those bytes decode back to it with its function. Left out: one whose encoding throws, as a one-way `Abi.map`'s, and one an `Abi.oneOf` holds that its first type does not encode, as a number under `Abi.oneOf(Abi.string, Abi.uint256)`. The same is by `Equal.equals`: a value holding a function made at each decode, or compared by reference (`Equal.byReference`), is never sent. None of these makes `Call.dehydrate` or `Call.recorded` fail: the other entries, and the result of the render, are given.
- An entry hydrated that no read took yet.
- What the memories no longer hold: a memory holds 1,000 answers of its function by default, so a build reading the symbols of 2,000 tokens sends 1,000 of them, unless `capacity` is raised (`Call.caching`, `Call.rule` or the definition's `cache`).
- From `Call.dehydrate` only: an answer at a block hash, kept for being at a hash, as a store leaves it. `Call.recorded` gives those: a page read at one block hash, read again at that hash in the browser, asks nothing.
- Where there is no `WeakRef` (an old runtime), no memory is tracked: `Call.dehydrate` gives nothing. `Call.recorded`, which notes its own reads, is whole, and every read works as before.

Sent as any other:

- A function the program keeps out of its store, `Call.rule(fn, { store: false })`: `store: false` is about the store alone.
- A `Fn.optional` over a type that itself decodes to an `Option`: `Some(None)` travels as the bytes of the inner `None`, not as `0x`.
- A function with no outputs: its answer is `0x`.
- A function and its twin by `Fn.rules` share a key: one entry is sent, with the earlier end, and an end wins over none.

An entry is decoded by whatever definition reads its key: the server and the browser read with the same definitions.

The trust a hydrated answer is given: the same as the node's. It is decoded with the function that reads it, and nothing else is checked: not that the contract answered it, not that it was the chain's state at the block its key names. Hydrate what your own server made, and send it the way the page itself travels.

What changes for a program, with no compile error: nothing until it calls one of the three. A server that sent values by hand, before and after:

- Before: the server read the card, wrote its values into the page by hand (each bigint as a string), and the browser either parsed them back into a program of its own or ran the card again and asked the node for all four calls.
- After: the server sends what `Call.recorded` gave for the render beside the page, the browser runs `Call.hydrate` and then the same `card`: `symbol`, `decimals` and `allowance` are served from what was sent, and `balanceOf`, which has no rule, is the one call asked.

New exports: `Call.dehydrate`, `Call.recorded`, `Call.hydrate`, `Call.Dehydrated`.

Size, rolldown, minified, beside the version before: a program that reads grows 0.26 to 0.28 kB (`erc20-read`, 212.6 kB from 212.3): what a read does to be taken, recorded and tracked. A program without a reader, and `abi`, are unchanged. `Call.hydrate` adds 0.86 kB more to `erc20-read`, `Call.dehydrate` 0.92 kB, `Call.recorded` 0.97 kB, and a program that names none of them ships neither the taking nor the encoding back.
