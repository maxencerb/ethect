---
"@ethect/core": minor
---

**A server sends what its reads keep, and a browser's reads take it: the same program runs on both, and the browser asks the node only for what the server did not read.**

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

// on the server: everything kept by a rule, as plain JSON
export const server = (me: Address.Address) =>
  Effect.gen(function* () {
    const html = yield* card(me);
    return JSON.stringify({ html, cache: yield* Call.dehydrate });
  });

// or only what one render read, at a block hash too
export const render = (me: Address.Address) => card(me).pipe(Call.recorded);

// in the browser: taken before the first read; `balanceOf` has no rule, and is the one call asked
export const browser = (sent: string, me: Address.Address) =>
  Effect.gen(function* () {
    const { cache } = JSON.parse(sent) as { readonly cache: Call.Dehydrated };
    yield* Call.hydrate(cache);
    return yield* card(me);
  });
```

- `Call.dehydrate`, an `Effect<Call.Dehydrated>`: every answer the memories of the program keep by a rule, on every chain, the standard's (`Erc20.decimals`, `symbol`, `name`) and the program's. It needs no service and sends no request: it reads the memories of the `Call.caching` in context, else the process's.
- `Call.recorded(effect)`: runs the effect, and gives `[dehydrated, result]`: the answers its own reads got through a memory, kept, joined or asked, and still kept when it ends, at a block hash too. Nothing another fiber read; the reads of its children and inside `Call.all` count. Nested, the outer has what the inner recorded. A failure of the effect is its failure. One signature: `effect.pipe(Call.recorded)` is typed.
- `Call.hydrate(dehydrated)`, an `Effect<void>`: takes it into the memories of the program. Run it before the first read, under the same `Call.caching` as the reads, or under none. It cannot fail and checks nothing when it is given. Run again, it merges: the later entry of a key wins.
- `Call.Dehydrated`: `{ readonly [key: string]: { answer: string; until?: number } }`. The key is the one a store has, `<chain id>:<key of the read>`; `answer` is the bytes the contract answered, as hex, so a bigint never travels; `until` is when the answer ends, in the milliseconds of the program's clock, absent for never. `JSON.stringify` takes it as it is, a `.json` file imports as it, and two merge with a spread. The 60 answers of the symbol, name and decimals of 20 tokens are 13.5 kB of JSON, 1.1 kB gzipped.

What a read does with a hydrated entry:

- The first read of its key that reaches the memory takes the entry out, before the store and the node. It is served when it has time left on the program's clock and its bytes decode with the function that read it, and then kept until its `until`, not for the rule's time; past it the rule applies again. Otherwise the entry is dropped and the node is asked: one that has ended, that is not the shape of an entry, or whose bytes do not decode. The read does not fail for it.
- A fresh read (`Call.fresh`) drops the entry and asks the node.
- A read that does not reach the memory leaves the entry where it is: `Call.uncached`, `Call.caching(false)`, `Call.rule(fn, false)`, an answer already kept.
- An answer served from what was hydrated is never written to a store.

Left out of both, with the reason:

- A read on its way: it has no answer yet.
- A kept revert: what travels is an answer a contract gave, and a revert is decoded by each read with its own errors.
- A memory not shared by chain: `Call.caching({ shared: false })`, a transport given for no chain, a wallet given for no chain. Its keys hold no chain, so a browser could not tell which chain an answer is of. These memories never take an entry either.
- `Fn.firstOf`: its key is its first function's, and its answer can be another's. It never takes an entry either.
- A value its function's outputs do not encode: one an `Abi.oneOf` holds that its first type does not encode, as a number under `Abi.oneOf(Abi.string, Abi.uint256)`.
- An entry hydrated that no read took yet.
- From `Call.dehydrate` only: an answer at a block hash, kept for being at a hash, as a store leaves it. `Call.recorded` gives those: a page read at one block hash, read again at that hash in the browser, asks nothing.
- A function the program keeps out of its store, `Call.rule(fn, { store: false })`, is sent and taken like any other: `store: false` is about the store alone.

The trust a hydrated answer is given: the same as the node's. It is decoded with the function that reads it, and nothing else is checked: not that the contract answered it, not the block. Hydrate what your own server made, and send it the way the page itself travels.

What changes for a program, with no compile error: nothing until it calls one of the three. A server that sent values by hand, before and after:

- Before: the server read the card, wrote its values into the page by hand (each bigint as a string), and the browser either parsed them back into a program of its own or ran the card again and asked the node for all four calls.
- After: the server sends `Call.dehydrate` (or `Call.recorded`) beside the page, the browser runs `Call.hydrate` and then the same `card`: `symbol`, `decimals` and `allowance` are served from what was sent, and `balanceOf`, which has no rule, is the one call asked.

New exports: `Call.dehydrate`, `Call.recorded`, `Call.hydrate`, `Call.Dehydrated`.

Size, rolldown, minified, beside the version before: a program that reads grows 0.31 to 0.33 kB (`erc20-read`, 212.6 kB from 212.3): what a read does to be taken, recorded and walked. A program without a reader, and `abi`, are unchanged. `Call.hydrate` adds 0.60 kB more to `erc20-read`, `Call.dehydrate` 0.76 kB, `Call.recorded` 0.75 kB, and a program that names none of them ships neither the taking nor the encoding back.
