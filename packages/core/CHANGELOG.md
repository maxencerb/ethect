# @ethect/core

## 0.1.0-alpha.6

### Minor Changes

- [#90](https://github.com/maxencerb/ethect/pull/90) [`463b2ab`](https://github.com/maxencerb/ethect/commit/463b2abebcc77c6db6613b75f46a9c7f4024a962) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking: a contract at an address reads with `yield*`, and `Call.read` is gone.** A contract is a function: given an address, its functions make calls to it. The call of a view is an effect, run with `yield*`, alone or beside others in `Call.all`. The call of a write is sent with `Tx.send`. An option is said by its word, as a key of the verb or piped around what it holds for.
  
  ```ts
  import { Call, Erc20, Transport, Tx } from "@ethect/core";
  
  const balance = yield* Erc20(USDC).balanceOf(me);
  const [decimals, head] = yield* Call.all([Erc20(USDC).decimals(), Call.blockNumber]);
  const before = yield* Erc20(USDC).balanceOf(me).pipe(Call.block(19_000_000n));
  yield* Erc20(USDC).transfer(to, 1_000_000n).pipe(Tx.send);
  yield* Weth(WETH).deposit().pipe(Tx.value(10n ** 18n), Tx.send);
  
  // a whole program, at one block and sent with two confirmations
  program.pipe(Call.block(19_000_000n), Tx.confirmations(2));
  ```
  
  What changes in a program. These are compile errors:
  
  - `Call.read({ to: USDC, data: Erc20.balanceOf(me) })` becomes `Erc20(USDC).balanceOf(me)`, or `Erc20.balanceOf(me).at(USDC)` for a function imported alone.
  - `Call.read(call, { block })` becomes `call.pipe(Call.block(block))`. So do `from`, `gas`, `stateOverride` and `blockOverride`: `Call.from`, `Call.gas`, `Call.stateOverride`, `Call.blockOverride`. `Call.unbatched` reads alone. What is piped holds for every read inside, `Call.all` and `Call.raw` too. A key given to the verb wins over what is piped, and the option piped nearest wins over one further out; a key given as `undefined` is not set. The reads the library makes for itself, those of ENS, are told nothing of what is piped around them.
  - `Call.read({ to, data: "0x…" })` becomes `Call.raw({ to, data: "0x…" })`, an effect of the bytes the node answers.
  - `Call.read(Call.blockNumber)` becomes `Call.blockNumber`: a state read is an effect too, as are `Call.balance`, `Call.timestamp` and the others.
  - `Call.withBlock(block)` becomes `Call.block(block)`.
  - `Call.batching(false)` becomes `Call.direct`, the reader that sends each read to its contract. `Call.batching(options)` is the reader that merges reads into Multicall3, as a layer.
  - `Call.Reader` was a reference with a default reader. It is a service without one: a layer gives it. `Call.reader({ call, callMany? })` makes the layer of a reader of your own, and `Call.How` is what it is given.
  - `Call.direct` was a reader, `{ call }`. It is a layer that gives one: `Effect.provideService(effect, Call.Reader, Call.direct)` becomes `Effect.provide(effect, Call.direct)`.
  - A `Call.Reader` has `read`, which runs a call with the options said around it, beside `call` and `callMany`. An object written by hand as a reader no longer is one, and a reader that delegated to `Call.direct.call(request)` takes the reader it wraps from the context instead:
  
  ```ts
  // before
  const Counted = Layer.succeed(Call.Reader)({
    call: (request) => Effect.andThen(Effect.sync(() => count++), Call.direct.call(request)),
  });
  
  // after
  const Counted = Layer.unwrap(
    Effect.gen(function* () {
      const inner = yield* Call.Reader;
      return Call.reader({
        call: (request) => Effect.andThen(Effect.sync(() => count++), inner.call(request)),
      });
    }),
  ).pipe(Layer.provide(Call.direct));
  ```
  - `Ens.layer()` needed the transport. It needs the reader too. Its reads are at `latest`, whatever is piped around them.
  - `Tx.send(calls, { transaction: { … } })` becomes `Tx.send(calls, { fields: { … } })`. The key is renamed wherever it holds the fields of a transaction: `Tx.submit`, `Signer.signTransaction(call, { fields })`, and the request a `Sender` is given to `submit`, for a signer of your own. `Tx.fields`, `Tx.from`, `Tx.batch`, `Tx.capabilities` and `Tx.confirmations` say the same around a send, `Tx.value(wei)` gives ether to the call of a payable function. `Tx.simulate` takes the sender `Tx.from` says, and the block and state overrides `Call.block` and `Call.stateOverride` say; its argument wins.
  - `Tx.send<A, E>(…)` with type arguments: it has one generic signature, so that `call.pipe(Tx.send)` keeps its errors. The type arguments are inferred.
  - The type `Call.Read`, the shape `{ to, data }`, is `Call.View`. `Call.Read<A, E>` names the read effect.
  - `Fn.Data` written by hand as `{ fn, args }`: data has `at`, and is made by calling the function. `deepStrictEqual(data, { fn, args })` fails.
  
  These change what runs, with no error to point at them:
  
  - `Transport.layer(chain)` gave the transport. It gives the transport and the reader that batches, and ships it. The transport alone is `Transport.bare(chain)`, and `Layer.merge(Transport.bare(chain), Call.direct)` reads without Multicall3. `Transport.chains` gives the reader too, and `Transport.bareChains` gives the chains alone.
  - `Eip1193.layer(provider)` gave the wallet as the transport. It gives the transport and the reader that batches, and ships it, so a dapp reads contracts through the wallet with that layer alone. The wallet alone is the new `Eip1193.bare(provider)`.
  - `Erc20` was a module of definitions. It is a contract: a function with the definitions on it, and `typeof Erc20` is `"function"`. So are `Erc721`, `Erc1155` and `Erc4626`. Each definition is still exported alone from `@ethect/core/Erc20` and the others. A contract keeps the names a function has of its own, `name`, `length`, `call` and the others, for its definitions, and so does a contract at an address.
  - `Signature.verify` checked a contract's signature through the reader. It asks the node itself, with one `eth_call`: a reader of your own does not see that call, and a program that verifies needs the transport alone.
  
  A program pays for the reader only where it reads a contract. With rolldown, minified: reading `balanceOf` is 205.6 kB on `Transport.layer`, from 200.7, and 188.1 kB on `Transport.bare` with `Call.direct`. One `Eth.getBalance` is 162.5 kB on `Transport.bare`, and 199.2 kB on `Transport.layer`, which ships the reader. A transfer on `Transport.bare` is 284.1 kB, or 280.1 kB with `transfer` imported alone. A read takes the same steps as before: one lookup in the context, then the reader.
  
  Removed: `Call.read`, `Call.withBlock`, the `false` of `Call.batching`, the default of `Call.Reader`, and the `transaction` key of `Tx.send`, `Tx.submit`, `Signer.signTransaction` and `Sender.submit`.

- [#90](https://github.com/maxencerb/ethect/pull/90) [`463b2ab`](https://github.com/maxencerb/ethect/commit/463b2abebcc77c6db6613b75f46a9c7f4024a962) Thanks [@maxencerb](https://github.com/maxencerb)! - **A definition says more than how long its answer holds: that a nonpayable function has no side effects, the gas one call takes, that its answer may be missing, that it comes in several shapes or from several functions.**
  
  `Erc20.symbol` and `Erc20.name` read MKR's 32 bytes. They failed to decode them; they decode both shapes now, a `string` and text in 32 bytes, and the answer stays a `string`. A program reads any token one way.
  
  ```ts
  import { Abi, Address, Call, Contract, Erc20, Fn } from "@ethect/core";
  import { Effect, Exit, Option } from "effect";
  
  const USDC = Address.makeUnsafe("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
  const MKR = Address.makeUnsafe("0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2");
  const WETH = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
  const QUOTER = Address.makeUnsafe("0x61fFE014bA17989E743c5F6cB21bF9697530B21e");
  
  // several shapes, one function: "USDC" from a string, "MKR" from 32 bytes
  export const symbols = Call.all([Erc20(USDC).symbol(), Erc20(MKR).symbol()]);
  
  // no side effects: QuoterV2 is nonpayable in its ABI, and read with the rule
  export const Quoter = Contract.rules(
    Abi.parse([
      "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
    ]),
    { quoteExactInputSingle: { sideEffects: false, gas: 500_000n } },
  );
  export const quote = (amountIn: bigint) =>
    Quoter(QUOTER).quoteExactInputSingle({
      tokenIn: WETH,
      tokenOut: USDC,
      amountIn,
      fee: 500,
      sqrtPriceLimitX96: 0n,
    });
  
  // a function that may be missing: `None` is kept an hour, a `Some` for good
  export const symbolOf = Fn.rules(Fn.optional(Erc20.symbol), {
    cache: {
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && Option.isSome(exit.value) ? "Infinity" : "1 hour",
    },
  });
  
  // several functions, one information: the asset under a wrapper
  const asset = Fn.view()("asset", { inputs: [], output: Abi.address });
  const underlying = Fn.view()("underlying", { inputs: [], output: Abi.address });
  export const underlyingOf = Fn.firstOf([asset, underlying], { cache: { timeToLive: "Infinity" } });
  export const unwrap = (wrapper: Address.Address) => underlyingOf().at(wrapper);
  ```
  
  - `sideEffects: false` in `Fn.rules` and `Contract.rules`, on a nonpayable function only: its call is a read from then on, an effect batched, merged and kept like a view's. Its type says `"view"`, and so does its `mutability`; that its ABI says nonpayable stays in its rules. A function not named stays a write. A view, a pure or a payable function does not take the field, in `Contract.rules` too, and a nonpayable function without it takes no read rule. Under a name several functions share, a function said to have no side effects is still sent, as the type of the name says: it reads under its signature, `Quoter(QUOTER)["quote(uint256)"](amountIn)`. A function named `then`, which a contract holds under its signature, is refused by `Contract.rules`: rule it with `Fn.rules`.
  - `gas` in `Fn.rules`, `Contract.rules`, and on `Fn.view` and `Fn.pure`: the most gas one call takes. `Call.batching({ maxGas })` bounds what one request holds, 50,000,000 by default, Geth's `--rpc.gascap`: 100 calls at 500,000, and a 101st leaves in a second request. A call that says none counts for 0, and so does a `gas` that is no positive number. A call heavier than `maxGas` leaves alone. `gas` is never sent: it weighs the call, and `Call.gas` still sets the `gas` of an `eth_call`. `Call.direct` counts nothing.
  - `gas` and `sideEffects: false` say nothing of the cache: a function that says only these is read past the cache, as one that says nothing.
  - `Fn.rules` has one signature, whose rules and mutability follow the function's: passed bare to a function of the program's own, it is typed. In a function generic over a mutability that reads, its answer's mutability is written `Fn.ReadAs<M>[M]`, which is `M`.
  - `Fn.optional(fn)`: the answer is an `Option`. `None` when the contract reverts with no data or answers no bytes, as an address without the function does, or one with no code yet; a revert with data is still the function's failure, and a failure of the node is a failure, never `None`. It is a function of its own, with the rules of `fn` in a rules object of its own: its answers are kept apart from those of `fn`. A duration keeps a `Some`, never a `None`, so an address with no code yet is asked again; a rule `(exit) => …` is given the `Option` and decides for both. At a block hash a `Some` is kept for good, and a `None` follows the rule as at a block number. Kept in a store, a `None` is `0x`.
  - `Abi.oneOf(...types)`: a type that decodes with the first of its types the bytes fit, and encodes with the first; its Solidity type, in a signature, is the first's, and so is its Schema. Its place is a lone value, a function's only output: the dynamic types first, at most one static type, last. There a dynamic type stands only where its offset leads past its own head, as an encoding's always does, so a lone word reads as the last, static type: a word of zeros is `0n` of `Abi.oneOf(Abi.string, Abi.uint256)`, not `""`. Refused when it is used:
    - types that take different room among the values around them: `Abi.oneOf(Abi.uint256, Abi.tuple([Abi.uint256, Abi.uint256]))`;
    - a static type anywhere but last: every type but the last is dynamic, as a static type reads the offset a dynamic answer starts with. `Abi.oneOf(Abi.bytes32, Abi.string)` is refused, `Abi.oneOf(Abi.string, Abi.bytes32)` is not. An `Abi.oneOf` among the types counts as static when one of its own types is. Two static types are refused too: `Abi.oneOf(Abi.bool, Abi.uint256)`.
  - What a program can still meet with `Abi.oneOf`:
    - Two dynamic types of one layout, a length then what it counts (`Abi.string` and `Abi.bytes`, `Abi.array(Abi.uint8)` and `Abi.bytes`), are told apart by nothing but their own checks: the first that fits reads. `Abi.oneOf(Abi.string, Abi.bytes, Abi.bytes32)` reads every answer of `bytes` as a `string`, what is no UTF-8 as U+FFFD.
    - Beside other values, a later type's word can be read as the first type's offset: `[Abi.oneOf(Abi.string, Abi.uint256), Abi.string]` decodes `(64, "hello")` as `["hello", "hello"]`.
    - As an item of an array or a field of a struct it is no safe place: the layout around it changes with the type the contract answered. In an array, a type can fit by reading the next items' words: `Abi.array(Abi.oneOf(Abi.array(Abi.uint8), Abi.bytes))` reads a `bytes[]` of 32-byte items as arrays of 32 numbers. A struct, a tuple or an array of fixed length is laid out as with the first type, which is dynamic: the static shape fails there with the decoder's own failure, as an offset that leads outside the data, and a word of zeros reads as the static type where the holder's offset of 0 points at it.
    - As an input, a value is encoded as the first type, or refused.
    - A type of its own that refuses after reading, `Abi.mapOrFail`, does not move on to the next type: its failure is the read's.
    - A try that fails is spent: an answer that makes it read again and again is refused within the decoder's bound, and 1,000 texts in 32 bytes under `Abi.array(Abi.oneOf(Abi.string, Abi.bytes32))` still decode.
  - `Erc20.symbol` and `name` read text in 32 bytes strictly, with a type that is not exported: UTF-8, then only zero bytes, else an `AbiError`: `No text in 32 bytes`, and the word. 32 zero bytes are `""`.
  - `Fn.firstOf(functions, { ask, cache })`: several functions that give the same information, read as one, called with the arguments they all take (checked both ways by the types), its answer the union of theirs. Each function is asked as itself: its own encoding, its own `gas`, its own way of asking, so a `Fn.optional` among them gives its `None`, and a `Fn.firstOf` among them asks its own. `gas` said of the `Fn.firstOf` itself counts for nothing. `ask: "together"`, the default, asks them all in one request, and the first in order that answers wins; `"inTurn"` asks the next only after one gives no answer. A revert, or an answer that does not decode, moves on; a failure of the node on a function placed before the one that answers fails the read, and one after it is not looked at. When none answers, the read fails with the last one's failure: what the last gave is never read with another function's type, and nothing is kept. An argument that does not encode fails the read with its `AbiError`. "The first that answers, else `None`" is `Fn.optional(Fn.firstOf([...]))`; at an address with no code it gives `None`.
    - What it remembers: the one that answered at an address, per chain or per transport as its memory is, asked alone later; when it no longer answers, all are asked again. As many addresses as the capacity its rule gives, the one read the longest ago leaving first; none under a capacity of 0. Nothing through a wallet given for no chain.
    - A memory is always made for it, with no `cache` too: it keeps no answer then, and a read on its way is shared. Its answers stay out of the store: its key is its first function's, and its answer can be another's, so no store is asked or written for it, whatever `Call.caching` and `Call.rule` say. The functions it asks are asked past their caches.
    - Past the cache, under `Call.caching(false)`, `Call.rule(fn, false)`, `Call.uncached`, or a read with `gas` or an override, it remembers nothing and asks all of them each time.
    - Read alone on a reader of the program's own that has `callMany`, it asks through `call`; inside a `Call.all`, its calls join the others in `callMany`.
    - `Fn.decode(underlyingOf, bytes)` reads bytes a node answered with the first function they fit.
  - `Fn.optional`, `Fn.firstOf` and `Abi.oneOf` ship only in a program that names them, or `Erc20` for `Abi.oneOf`.
  
  What changes in a program, with no compile error. Each is what a program did before, then what it does now:
  
  - `Erc20(MKR).symbol()` and `name()`. Before: an `AbiError`. After: `"MKR"`, `"Maker"`.
  - `Erc20(token).symbol()` and `name()` at a token that answers neither a string nor text in 32 bytes. Before: an `AbiError` of a string. After: an `AbiError` that says the 32 bytes are no text either: `No text in 32 bytes`, and the word.
  
  New exports: `Fn.optional`, `Fn.firstOf`, `Fn.FirstOf`, `Fn.FirstOfOptions`, `Fn.NoSideEffects`, `Fn.RulesBy`, `Fn.ReadAs`, `Abi.oneOf`, `Contract.Ruled`, the option `maxGas` of `Call.batching`, `sideEffects` and `gas` in `Fn.rules` and `Contract.rules`, and `gas` on `Fn.view` and `Fn.pure`.
  
  Size, rolldown, minified, beside the version before:
  
  - A program that reads grows 0.37 kB (`get-balance`, 204.5 kB): the gas the cut counts, and how the read path asks a function that says how. `abi` grows 77 bytes (45.4 kB).
  - A program that imports `Erc20` grows 1.2 kB more: `Abi.oneOf`, and the 32-byte text of `symbol` and `name` (`erc20-read`, 212.3 kB from 210.8; a transfer on `Transport.bare`, 285.5 kB from 284.3; `abi` through `Contract`, 50.9 kB from 49.7).
  - `Fn.optional` adds 0.29 kB to a program that reads `Erc20`, `Fn.firstOf` 1.4 kB.

- [#90](https://github.com/maxencerb/ethect/pull/90) [`463b2ab`](https://github.com/maxencerb/ethect/commit/463b2abebcc77c6db6613b75f46a9c7f4024a962) Thanks [@maxencerb](https://github.com/maxencerb)! - **A server sends what its reads keep, and a browser's reads take it: the same program runs on both, and the browser asks the node only for what the server did not send.**
  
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

- [#90](https://github.com/maxencerb/ethect/pull/90) [`463b2ab`](https://github.com/maxencerb/ethect/commit/463b2abebcc77c6db6613b75f46a9c7f4024a962) Thanks [@maxencerb](https://github.com/maxencerb)! - **A wallet its user moves is read, planned and sent on the chain it is on now, and every anvil keeps its own answers: a test that starts its own node reads its own contracts with nothing beside its transport.**
  
  ```ts
  import { Effect, Layer } from "effect";
  import { Address, Chain, Eip1193, Erc20, Signer, Transport, Tx } from "@ethect/core";
  import { anvil } from "@ethect/core/chains";
  
  declare const provider: Eip1193.Provider;
  
  const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
  
  // the wallet, on whatever chain its user chose: they can move it between two clicks
  const Wallet = Layer.merge(Eip1193.layer(provider), Signer.wallet(provider));
  
  // each click plans and sends on the chain the wallet is on at that click
  export const tip = Tx.send({ to: TO, value: 10n ** 15n }).pipe(Effect.provide(Wallet));
  
  // a test that starts its own anvil: every anvil is chain 31337, and what one answered is
  // never given for another
  export const symbolOn = (url: string, token: Address.Address) =>
    Erc20(token)
      .symbol()
      .pipe(Effect.provide(Transport.layer(anvil.pipe(Transport.http(url)))));
  
  // to share by chain anyway, as to try a page that hydrates against anvil
  export const shared = Chain.make({ ...anvil, local: false });
  ```
  
  - `Transport.chainId` through a wallet given for no chain (`Eip1193.layer`, `Eip1193.bare`) asks `eth_chainId` each time: not every wallet says it moved. Those who ask at once share one request, so a plan made while its user moves the wallet can be for the chain it left: `Signer.wallet` then asks to switch back, and the plan and the send stay on one chain. A transport given for a chain never asks: its chain is its id.
  - What the reader of `Eip1193.layer` learns of a chain through such a wallet, whether it is ArbOS and how its base fee is read, is kept by chain id. A group that holds `Call.blockNumber`, `Call.blockHash` or `Call.baseFee` beside other reads, or one of them alone under an override, asks `eth_chainId` first, then uses what is known of that chain. What it learns is kept for that chain once the wallet is sure to be on it: ArbSys gave its id beside an `eth_chainId` that gave it too, or an `eth_chainId` asked after the group gives it again. The reads of that group wait for that last `eth_chainId`: one round trip, mostly on the first group of each chain. Two moves it cannot see: a group read with what was kept while its user moves the wallet can answer for the chain the wallet left, as any read through a moving wallet can, and a wallet moved away and back within the few requests of one group is not noticed. When `eth_chainId` fails, the group learns for itself alone, and only the reads that need the chain can fail. Any other group, and a read alone with no override, asks nothing more and keeps nothing: where Multicall3 is, and whether the node takes an override, is asked again at each such group that needs it. Another reader over such a wallet, `Eip1193.bare` with `Call.batching`, keeps what it learns for one group. Through any other transport nothing changes.
  - `Chain.Fields` has `local?: boolean`, and `Chain.make` takes it: a chain whose id names no one chain, a node for development started again from nothing under the same id. `anvil` from `@ethect/core/chains` is local. A Hardhat node is too, as `Chain.make({ ...anvil, name: "Hardhat" })`.
  - On a local chain, each transport keeps its own answers, as under `Call.caching({ shared: false })`. No store is asked or written, `Call.dehydrate` and `Call.recorded` send nothing of it, and `Call.hydrate` gives it nothing: a key holds the chain id, and that id names every node started under it.
  - A `Call.all` given to a `Call.all`, which the types refuse, dies before anything is asked.
  
  What changes in a program, with no compile error:
  
  - A wallet given for no chain that its user moves, and that says nothing of it. Before: the first answer of `eth_chainId` was kept, so a plan, a send and ENS were for the chain the wallet had left. After: for the chain it is on.
  - The reader that batches, through such a wallet moved from Arbitrum: before, a `Call.blockNumber` beside other reads was still read through ArbSys on the next chain, and failed. After: the next group reads the chain it is on. Before, a chain without Multicall3 also left what was learnt there to the next chain: right answers, with more requests. After: it is not kept.
  - The requests through `Eip1193.layer`, each shape run three times:
    - Two `Tx.submit`: 8, from 7. Each send after the first asks `eth_chainId` once more.
    - `Call.chainId` alone: 3, from 1. It is the wallet's chain id, asked each time.
    - A `Call.all` of contract reads, or `Call.blockNumber` alone: 3, as before.
    - `Call.all([Call.blockNumber, token.balanceOf(me)])`: 8, from 4, on a chain that is not ArbOS. 10, from 7, on Arbitrum. `Call.all([Call.baseFee, token.balanceOf(me)])`: 8, from 4. Each group asks `eth_chainId` once. The first group on a chain asks it once more: beside ArbSys on an ArbOS chain, else after the group, before what it learnt is kept.
    - `Call.blockNumber` or `Call.baseFee` alone under an override asks `eth_chainId` as such a group does.
    - A `Call.all` of contract reads on a chain without Multicall3: 6, from 4. Each group tries Multicall3 first, then places it. On such a chain whose node also refuses overrides, each group is 6 requests, from 3 after the first.
  - A test suite that starts an anvil per test. Before: every anvil of a process shared one memory by chain 31337, so a contract deployed again at the same address read the first one's `symbol`, unless the test said `Call.caching({ shared: false })`. After: each transport keeps its own answers, and that line can go. A test over a fork still needs it: a fork keeps the id of the chain it forks, and is not local.
  - A store, `Call.dehydrate`, `Call.recorded` and `Call.hydrate` against anvil. Before: anvil's answers were stored, sent and taken by chain 31337. After: none of them. `Chain.make({ ...anvil, local: false })` gives the old way.
  - A `Call.all` given to a `Call.all`, silenced with a cast. Before: it sent an `eth_call` with no `to`, then died. After: it dies before any request, with a `TypeError` as its defect.
  
  New: the field `local` of `Chain.Fields`. No new export.
  
  Size, rolldown, minified, beside the version before: a program that reads grows 72 to 86 bytes, 14 with `Call.direct` (`erc20-read`, 212,657 bytes from 212,574; `get-balance`, 204.8 kB from 204.7). A program that reads through `Eip1193.layer` grows 713 bytes (`erc20-read` through the wallet, `ethect-wallet` in the bench: 201,969 bytes from 201,256): its reader asks the wallet's chain, and keeps what it learns of a chain by chain id once sure. A send without a reader grows 37 to 52 bytes (`send-tx` on `Transport.bare`, 276.7 kB): `Transport.chainId` asks whether its transport is a wallet given for no chain. `abi`, a program that signs and a program without a reader that sends nothing are unchanged.

- [#90](https://github.com/maxencerb/ethect/pull/90) [`463b2ab`](https://github.com/maxencerb/ethect/commit/463b2abebcc77c6db6613b75f46a9c7f4024a962) Thanks [@maxencerb](https://github.com/maxencerb)! - **A definition says how long its answer holds, and the reader follows it.** `cache` on a definition takes what Effect's `Cache.makeWith` takes, except the lookup, which is the read: `timeToLive` and `capacity`. A program reads as it does without rules.
  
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

## 0.1.0-alpha.5

### Minor Changes

- [#84](https://github.com/maxencerb/ethect/pull/84) [`8d8f66f`](https://github.com/maxencerb/ethect/commit/8d8f66f242fefd876afa69841fa917e7968fc97d) Thanks [@maxencerb](https://github.com/maxencerb)! - **The hex of what a node answers is checked by its shape, and in full where a program asks. Decoding a large answer takes a little over half the time it takes with every digit read: 5,000 logs in 2.1 ms for 4.0 ms, the receipts of a block in 0.63 ms for 1.1 ms, a block with its 295 transactions in 0.43 ms for 0.73 ms.** Those are measured with the other changes of this release to the decoder.
  
  ```ts
  import { Layer } from "effect";
  import { Hex } from "@ethect/core";
  import { Eth } from "@ethect/core/rpc";
  
  // by shape, the default: nothing to write
  const logs = Eth.getLogs({ fromBlock: 19_000_000n, toBlock: 19_000_010n });
  
  // every digit of one answer
  const checked = logs.pipe(Hex.withCheck("strict"));
  
  // every digit of every answer of a program
  const Strict = Layer.succeed(Hex.Check, "strict");
  
  // by shape again for one call of a strict program
  const receipts = Eth.getBlockReceipts("latest").pipe(Hex.withCheck("shape"));
  ```
  
  | In an answer                             | `"shape"`, the default               | `"strict"`                      |
  | ---------------------------------------- | ------------------------------------ | ------------------------------- |
  | a hash                                   | 66 characters that start with `0x`   | and 64 hex digits               |
  | an address                               | 42 characters that start with `0x`   | and 40 hex digits               |
  | other bytes: calldata, code, a signature | a string that starts with `0x`       | and hex digits only             |
  | a quantity                               | every digit is read                  | every digit is read             |
  
  **What changes for a program that does nothing.** An answer whose hash, address or bytes hold a character that is no hex digit failed with a `CodecError`, and is now decoded, in lowercase. A value of another type, of another length or with no `0x` fails as before, and so does a quantity that is no number. A node a program chose is trusted to send hex where hex goes: one that is not is read with `"strict"`, and so is an answer whose hex goes into HTML or a URL without being escaped.
  
  - `Hex.Check` is a reference, `"shape"` where nothing provides it, and `Hex.withCheck(check)` provides it to an effect, as `Call.withBlock` does a block. The nearest one counts. What a subscription pushes follows the check of the effect that runs the stream, or the one given to the stream with `Stream.provideService(stream, Hex.Check, "strict")`.
  - Reads that leave in one `eth_call` share its answer: it is checked in full as soon as one of them asks for `"strict"`.
  - Only answers are concerned. What a program passes in is read in full as before: an address made with `Address.make`, the params of a method, the arguments of a call. So is ABI data, and every schema decoded with Schema itself, `Hash.schema` and `Address.wireSchema` included. A schema made with `Hex.matching` has no shape of its own: its pattern runs on every answer.
  - `Tx.simulate` reads the answer of its executor digit by digit, and asks for `"strict"` itself.

### Patch Changes

- [#84](https://github.com/maxencerb/ethect/pull/84) [`8d8f66f`](https://github.com/maxencerb/ethect/commit/8d8f66f242fefd876afa69841fa917e7968fc97d) Thanks [@maxencerb](https://github.com/maxencerb)! - **The decoder of a node's answers takes fewer steps for what answers are made of: 5,000 logs decode in 2.1 ms for 2.6 ms, the receipts of a block in 0.63 ms for 0.71 ms, and one transaction in 1.4 µs for 1.55 µs.** Every value is the same, with its keys in the same order.
  
  - A hash, an address or a quantity is read by one call of the schema's own getter, where a closure of the decoder stood between the two.
  - A field that is a value or `null` is read with no member to look for.
  - A list is copied at its length, then each element is replaced by what it decodes to. The list of the answer is not written to.
  - The checks of a node are found once, when the decoder is built, and no longer for each value.

- [#82](https://github.com/maxencerb/ethect/pull/82) [`1fb9d07`](https://github.com/maxencerb/ethect/commit/1fb9d07490ab1ec98bc9d380dd26ade59d12bad7) Thanks [@maxencerb](https://github.com/maxencerb)! - **The peer dependency now asks for `effect ^4.2.1`: the package is built, tested and documented on Effect 4.2.1.** An application on `effect` 4.1 has to move to 4.2.1 to take this version. Nothing else changes: no source file of the package needed a change, and the built files are the same code as on 4.1.7.
  
  - A call costs less, with nothing changed here. Effect 4.2 makes a span for less, and no longer rebuilds what a fiber keeps of its context when only the span changes. One `Eth.getBalance` over a transport that answers at once takes 1.0 µs instead of 1.4, 3.8 µs instead of 4.6 through `Transport.measured`, and one `Eth.call` 4.6 µs instead of 5.1. Encoding params and decoding an answer take what they took.
  - A bundle is a little larger, by what Effect 4.2 adds to its runtime and to `HttpClient`. One `Eth.getBalance` over HTTP is 160.8 kB minified and 54.2 kB gzipped, where it was 157.8 and 53.1. A program that only signs a message is 93.7 kB, where it was 92.0.
  - In a browser, Effect 4.2 no longer yields a fiber through a nested `setTimeout`, which a browser holds for 4 ms: it uses `scheduler.postTask`, or a `MessageChannel` in Safari. Not measured here.
  - In the docs, the `effect/ui` example of "Errors across a boundary" is now type-checked with the others.

- [#83](https://github.com/maxencerb/ethect/pull/83) [`62a6254`](https://github.com/maxencerb/ethect/commit/62a62544a9f2326c4dca722b21808185871048db) Thanks [@maxencerb](https://github.com/maxencerb)! - **A read, a batch of reads and a wait are 8 to 26% faster: the functions on those paths no longer make a generator function at each call.** `Effect.gen(function* () { … })` written inside a function makes a new generator function every time the function is called, and V8 sets each one up again on its first call: about 0.4 µs for each. Sixty-four of them are now defined once, with `Effect.fnUntraced`: in the reads, the local and wallet signers, `Tx.plan`, `Tx.submit`, `Tx.send`, `Tx.wait`, `Tx.simulate`, the ENS lookups and the wallet connections.
  
  A read alone takes 3.4 µs instead of 4.6 µs with `Call.batching(false)`, and 5.0 µs instead of 6.0 µs through the default reader. `Call.all` of 100 reads takes 370 µs instead of 408 µs, and `Tx.wait` of a transaction already mined 18.1 µs instead of 19.8 µs. `Tx.submit` with a local key takes what it did, about 300 µs.
  
  Nothing changes in what these functions do, give or fail with, nor in their types or their spans.

- [#84](https://github.com/maxencerb/ethect/pull/84) [`8d8f66f`](https://github.com/maxencerb/ethect/commit/8d8f66f242fefd876afa69841fa917e7968fc97d) Thanks [@maxencerb](https://github.com/maxencerb)! - **Decoding what a node answers is 8 to 16% faster: the checks of `Hex`, `Hash`, `Address` and `Quantity` say the test they run, and a quantity how it is read with no Effect made.** The decoder of a method's answer calls those in place of Schema's filter and getter: 5,000 logs decode in 4.9 ms for 5.4 ms, a block with its 295 transactions in 0.80 ms for 0.91 ms, and one transaction in 1.9 µs for 2.3 µs. Schema still runs the filter and the getter themselves, so every value is the same and errors read as before.

- [#84](https://github.com/maxencerb/ethect/pull/84) [`8d8f66f`](https://github.com/maxencerb/ethect/commit/8d8f66f242fefd876afa69841fa917e7968fc97d) Thanks [@maxencerb](https://github.com/maxencerb)! - **A quantity of up to 13 digits is read in one pass over its digits: a block number, an index, a nonce, a timestamp.** It was checked to be hex, then given to `BigInt` or `Number` to read again. 5,000 logs decode in 2.6 ms for 3.4 ms, and a block with its 295 transactions in 0.47 ms for 0.56 ms. A longer quantity, such as an amount in wei, is read as before, and every quantity decodes to the same number: leading zeros and `"0x"` included.

## 0.1.0-alpha.4

### Minor Changes

- [#76](https://github.com/maxencerb/ethect/pull/76) [`aa6c0e8`](https://github.com/maxencerb/ethect/commit/aa6c0e8f085bf10f6e0e364b722c5242d651b4e0) Thanks [@maxencerb](https://github.com/maxencerb)! - A program that only encodes, decodes or signs ships no Effect Schema. An ABI type is a codec of plain functions, no longer a Schema, and the errors of encoding, decoding, reverts and signers are `Data` classes. Their Schemas are there when a program asks for them.
  
  ```ts
  import { BigDecimal, Data, Result, Schema } from "effect";
  import { Abi, Err, Tx } from "@ethect/core";
  
  // a conversion that cannot fail: two plain functions
  const Usdc = Abi.uint256.pipe(
    Abi.map({
      decode: (raw: bigint) => BigDecimal.make(raw, 6),
      encode: (amount: BigDecimal.BigDecimal) => BigDecimal.scale(amount, 6).value,
    }),
  );
  
  // a conversion that can refuse a value: its error is beside `AbiError`, in every type built on it
  class OverHundred extends Data.TaggedError("OverHundred")<{ readonly percent: number }> {}
  const Percent = Abi.uint16.pipe(
    Abi.mapOrFail({
      decode: (bps: number) => Result.succeed(bps / 100),
      encode: (percent: number) =>
        percent > 100 ? Result.fail(new OverHundred({ percent })) : Result.succeed(Math.round(percent * 100)),
    }),
  );
  
  // a Schema, on demand, and a type of a Schema
  const Pool = Schema.Struct({ fee: Abi.schema(Abi.uint24) });
  const Amount = Abi.uint256.pipe(Abi.schema, Schema.brand("Amount"), Abi.fromSchema);
  
  // the Schema of an error class
  class EnforcedPause extends Err.make("EnforcedPause", {}) {}
  const Reverted = Tx.Reverted.schema([EnforcedPause].map(Err.schema));
  ```
  
  - `Abi.map({ decode, encode })` makes a type of your own with two total functions. A function that throws is a defect, as everywhere in Effect, not an `AbiError`.
  - `Abi.mapOrFail({ decode, encode })` takes functions that return a `Result`. `Abi.Type<T, E>` has one `E` for both directions, and every struct, tuple, array, function, event and error built on the type carries it: `Fn.encode(quote(120))` is `Effect<Hex, AbiError | OverHundred>`, `Call.read` fails with `OverHundred` among its errors, and `Effect.catchTag("OverHundred", …)` catches it. Where a value that does not decode means "not this one", the error is read so too: a log that does not decode is left out of `Ev.decode`, revert data that does not decode is a `Revert.Unknown`. A filter of `Ev.logs`, `Ev.pages` and `Ev.watch` fails with `Ev.FilterError<E>`, the errors of its indexed fields. When `E` is `never`, a type of `Abi` or of `Abi.map`, nothing changes in what a function, a read or a send fails with.
  - `Abi.schema(type)` is the Schema of a type, built the first time it is asked for. `Abi.fromSchema(schema)` is a type of a Schema built on the Schema of a type: a brand, a check, a transformation. That program ships Schema. The Schema is synchronous and needs no service: one that throws or waits fails with an `AbiError`, and the types refuse one that needs a service. One whose encoded side is not the plain value of the type it is built on, such as `Schema.toType(Abi.schema(type))`, fails with an `AbiError` instead of writing bytes from it.
  - `Err.schema(C)` is the Schema of an error class: a custom error, `AbiError.AbiError`, `Revert.Reason`, `Revert.Panic`, `Revert.Unknown`, `Signer.Error` and `Signer.Rejected`, built the first time it is asked for. The JSON of every error is the same as before, byte for byte, and reads back as an instance of its class. `Err.Schemable` is what it takes.
  - `Effect.catchTag`, `instanceof`, the fields and the messages of every error are unchanged.
  - Bundled with rolldown, minified: the `abi` program of the bench is 43.4 kB instead of 100.8 kB, `sign` 92.6 kB instead of 145.5 kB.
  
  What breaks:
  
  - An `Abi.Type` is no Schema. `Schema.is(Abi.uint8)`, `Schema.Struct({ fee: Abi.uint24 })` and `Arbitrary.schema(Abi.address)` take `Abi.schema(type)`. A type of your own made with `Abi.uint256.pipe(Schema.decodeTo(…))`, `.pipe(Schema.brand(…))` or `.check(…)` is now `Abi.map`, `Abi.mapOrFail`, or `type.pipe(Abi.schema, …, Abi.fromSchema)`.
  - `Abi.Type`, `Abi.Reference` and `Abi.Indexed` have a second parameter, `E`. A type that matches one with `infer` matches `Abi.Type<infer T, any>`: `Abi.Type<infer T>` does not match a type of `Abi.mapOrFail`.
  - `Fn.Fn`, `Fn.Data`, `Call.Read`, `Call.Call`, `Tx.Step` and `Tx.Failure` have one more parameter, `F`, last, `never` by default: what the types of your own of a function fail with. A pattern that names every parameter, such as `Fn.Data<any, infer E, any>`, names one more: `Fn.Data<any, infer E, any, any>`.
  - The `indexed` of an event class holds the types of its indexed fields, `Abi.Indexed<T, E>`, instead of the values a filter takes. `Ev.Filter` reads the values from them, unchanged.
  - `AbiError.AbiError`, `Revert.Reason`, `Revert.Panic`, `Revert.Unknown`, `Signer.Error`, `Signer.Rejected` and every class of `Err.make` are `Data.TaggedError` classes, no Schemas. `Schema.Union([EnforcedPause, Call.Error])` is `Schema.Union([Err.schema(EnforcedPause), Call.Error])`, and `Schema.toCodecJson(AbiError.AbiError)` is `Schema.toCodecJson(Err.schema(AbiError.AbiError))`.
  - `Tx.Reverted.schema(errors)` takes Schemas: `Tx.Reverted.schema(Err.of(calls).map(Err.schema))`.
  - `Err.Listed` is removed: `Tx.Reverted.schema` takes any Schemas, and `Err.Schemable` is what `Err.schema` takes. `Err.Class` and `Err.Declared` are no Schemas. A field named `_tag` of `Err.make` is left out of the type of an instance too.
  - `new` of an `Abi.Class` checks nothing: a field that is missing, or of the wrong JavaScript type, is refused when the instance is encoded. Instances still compare by their fields.
  - The `AbiError` of a `bytes` or `bytesN` value that is not hex says what is expected, `Expected hex of whole bytes` or `Expected 32 bytes of hex`, instead of `Expected <filter>`.

- [#66](https://github.com/maxencerb/ethect/pull/66) [`9b40cd3`](https://github.com/maxencerb/ethect/commit/9b40cd30f1eb1a75142459aeab531702cb6410c8) Thanks [@maxencerb](https://github.com/maxencerb)! - **Every module has a path of its own.** `Eth`, `Net`, `Web3`, `Txpool`, `Wallet`, `Anvil` and `Evm` are imported from `@ethect/core/rpc/Eth` and the like, and the standard contracts from `@ethect/core/Erc20`, `@ethect/core/Erc721`, `@ethect/core/Erc1155` and `@ethect/core/Erc4626`. A path gives the module its entry point exports. esbuild keeps every definition of a namespace a program takes from an entry point, and what the program reads of a module taken from its own path: the `Eth.getBalance` program of the docs is 168.0 kB minified with every module imported by path, against 183.9 kB with `Eth` taken from `@ethect/core/rpc`.
  
  The package imports Effect module by module. Its modules are written `import { Effect, Schema } from "effect"`, and the build now writes each name as `import * as Effect from "effect/Effect"`. esbuild made an object of each namespace taken from the `effect` barrel, with every export of its module in it: a program bundled with esbuild is 245 to 334 kB smaller, minified. `keccak256` alone was 326.4 kB, and is 81.4 kB as the docs write it, 6.5 kB imported by path. rolldown gives the same bytes as before. Node loads fewer modules: `@ethect/core/chains` 36 instead of 269, in 8 ms instead of 71, `@ethect/core/Address` 152 instead of 263, `@ethect/core/rpc` 244 instead of 340, `@ethect/core` 472 instead of 544.
  
  `Block.watch` shares its stream without `Stream.share`, whose `PubSub` every program that waits for a transaction shipped: sending a transaction and waiting for its receipt is 20.8 kB smaller, minified. It behaves as before: one poller or subscription per transport, started by the first watcher and stopped by the last, the latest block given at once to a watcher who joins, and every block after it to each.

- [#64](https://github.com/maxencerb/ethect/pull/64) [`842d300`](https://github.com/maxencerb/ethect/commit/842d3000b6ef8e11305bfd9573a07bd0e1eb76af) Thanks [@maxencerb](https://github.com/maxencerb)! - **Behaviour change: the reader no longer waits 5 ms.** The default `window` of `Call.batching` is now `0`: a read leaves with the reads issued with it, and reads no clock. A read alone used to wait 5 ms before it was sent; it is now sent at once. Reads issued together still merge into one `eth_call`: the fibers of one `Effect.all` or `Effect.forEach` with `concurrency`, fibers forked together, and programs run with `Effect.runPromise` at once. Reads issued a little apart, which the 5 ms used to merge, now leave apart: `Call.batching({ window: "5 millis" })` brings the old default back. Under a test clock a read no longer needs `Call.batching({ window: 0 })` to leave.
  
  Less work on every call:
  
  - A method's span no longer captures a stack trace for each call: it always pointed at `Method.ts`. The span is still there, with its name and kind.
  - `Transport.http` builds the failure of an answer that is no JSON-RPC only when there is one. The HttpClient span and the `traceparent` header stay.
  - `Transport.eip1193` and `Eip1193.layer` build the Debug log of a request only when Debug is enabled (`LogLevel.isEnabled("Debug")`). The log is the same when it is.
  - The `eth_call`s the library builds for reads, with only an address, calldata, a sender and a block, are written as the wire wants them, without running the twenty fields of `TransactionRequest` and the `BlockId` union: `to` and `from` in EIP-55, as before. `Eth.call` encodes as it did, and so do reads with gas, a fee or an override.
  - `Call.timestamp`, `Call.gasLimit`, `Call.baseFee` and `Call.blockHash`, read without batching, decode the five fields of the block they use, not the whole block.
  - `Transport.measured` makes the metrics of each method of a transport once, with their attributes, not for each request.

- [#72](https://github.com/maxencerb/ethect/pull/72) [`5779660`](https://github.com/maxencerb/ethect/commit/5779660203549ac49b06dbf98e2d9a09a496c062) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking: a function gives data, and the address is the call's.** A function of a contract is a JS function: calling it gives its data, the function and its arguments, and nothing is encoded or sent. A call puts that data at an address, `{ to, data }`. The same shape is read, sent and simulated.
  
  ```ts
  import { Call, Erc20, Fn, Tx } from "@ethect/core";
  
  const balance = yield* Call.read({ to: USDC, data: Erc20.balanceOf(owner) });
  const [decimals, block] = yield* Call.all([{ to: USDC, data: Erc20.decimals() }, Call.blockNumber]);
  yield* Tx.send({ to: USDC, data: Erc20.transfer(to, 1_000_000n) });
  yield* Tx.send({ to: WETH, data: Weth.deposit(), value: 10n ** 18n });
  
  const calldata = yield* Fn.encode(Erc20.transfer(to, 1_000_000n)); // no node, no reader
  const decoded = yield* Fn.decode(Erc20.balanceOf, returned);
  ```
  
  What changes in a program, most of it mechanical:
  
  - `Erc20.at(T).f(x)` and `C.at(T).f(x)` become `{ to: T, data: Erc20.f(x) }`, and `f.at(T)(x)` becomes `{ to: T, data: f(x) }`.
  - `yield* c.f(x)`, a view read as an effect, becomes `yield* Call.read({ to, data: C.f(x) })`. Data is no effect.
  - `C.fn.f`, `C.ev.E` and `C.err.X` become `C.f`, `C.E` and `C.X`: a contract is one flat record of its definitions.
  - `c.extend(m)` becomes `Contract.extend(c, m)`. Either side can be a standard's module: `Contract.extend(Erc20, Abi.parse(["error Paused()"]))`.
  - `Fn.encodeInput(f, ...args)` becomes `Fn.encode(f(...args))`, and `Fn.decodeOutput(f, data)` becomes `Fn.decode(f, data)`.
  - A payable `f(...args, { value })` becomes `{ to, data: f(...args), value }`. `value` goes with the data of a payable function, with raw bytes, or alone; with any other function it is a type error.
  - `Call.make({ to, data, value })` becomes the object literal `{ to, data, value }`. Raw bytes are read as `Hex`: `Call.read({ to, data: "0x…" })`.
  - `yield* Call.blockNumber` becomes `yield* Call.read(Call.blockNumber)`. A state read is a call, read alone or beside others in `Call.all`.
  - `Call.View<A, E>` becomes `Call.Read<A, E>`. A call's fields are `{ to, data, value }`, where `data` is `Fn.Data` (`data.fn`, `data.args`) or raw `Hex`.
  
  A contract, from `Contract.make`, `Abi.parse` or `Abi.fromJson`, is one record with its functions, events and errors side by side, and its errors are failures of every function reached through it. A name that two kinds share, as a function and an event `Moved`, belongs to neither: each is under its kind and signature, `C["event Moved(uint256)"]`, and nothing is under `C.Moved`. A definition named `then` is under its kind and signature too, `C["function then(uint256)"]`, so that a record is never thenable. A name that several functions share picks one by its arguments, and each is under its signature, as before. `Fn.is`, `Ev.is` and `Err.is` tell apart the definitions of a JSON ABI read at run time.
  
  A standard is a module of definitions: `Erc20.transfer`, `Erc20.Transfer`, from `@ethect/core` or `@ethect/core/Erc20`. `Erc4626` exports everything of `Erc20`. Each function of `Erc721.safeTransferFrom` is also exported under its signature, `Erc721["safeTransferFrom(address,address,uint256,bytes)"]`.
  
  A program pays for what it uses. One that only encodes and decodes ships no reader and no Multicall3: the `abi` program of the size suite is 100.8 kB minified with rolldown instead of 156.2. A transfer ships no reader either: 280.6 kB instead of 302.7. Building 1,000 `balanceOf` calls takes 4.8 µs, against 5.9 µs with a contract bound once and 116.5 µs with `Erc20.at` written for each call.
  
  Removed: `Contract.at` and every bound contract (`Erc20.at`, `fn.at`), the members `fn`, `ev`, `err` and `extend` of a contract, `Contract.Contract`, `Contract.Bound`, `Call.make`, `Call.View`, `Call.TypeId`, `Fn.encodeInput`, `Fn.decodeOutput` and `Fn.Payment`.

- [#77](https://github.com/maxencerb/ethect/pull/77) [`f5d80b0`](https://github.com/maxencerb/ethect/commit/f5d80b0c2d13e01acf79ae4a73f8ad01897c8885) Thanks [@maxencerb](https://github.com/maxencerb)! - No error class is a Schema. `RpcError`, `TransportError`, `CodecError`, `Tx.Reverted`, `Tx.Dropped`, `Tx.Unsupported`, `Tx.Partial`, `Transport.UnknownChain` and `Ens.Error` are `Data.TaggedError` classes, as `AbiError`, the reverts, the signer errors and custom errors already are. `Err.schema(C)` gives the Schema of each, built the first time it is asked for.
  
  ```ts
  import { Schema } from "effect";
  import { Err, RpcError, Transport, Tx } from "@ethect/core";
  
  const Failure = Schema.Union([Err.schema(Tx.Dropped), Err.schema(Transport.UnknownChain), Transport.Error]);
  const Node = Schema.toCodecJson(Err.schema(RpcError.RpcError));
  ```
  
  - The JSON of every error is the same as before, byte for byte, and reads back as an instance of its class.
  - `Effect.catchTag`, `Effect.catchReason` on the `reason` of an `RpcError` and of a `TransportError`, `instanceof`, the fields and the messages are unchanged.
  - `Call.Error` and `Transport.Error` are still Schemas, the unions of the Schemas of their errors.
  - A node's error object is read as a plain value, `RpcError.Wire`, then the class is built from it, as before.
  - `RpcError.Encoded` is an `RpcError` as its Schema writes it. `Tx.RevertedEncoded` names it for its `cause`.
  
  What breaks:
  
  - An error class in a Schema of your own: `Schema.Union([Tx.Dropped, RpcError.RpcError])` is `Schema.Union([Err.schema(Tx.Dropped), Err.schema(RpcError.RpcError)])`, and `Schema.toCodecJson(Tx.Reverted)` is `Schema.toCodecJson(Err.schema(Tx.Reverted))`.
  - `Schema.is(RpcError.RpcError)` and `(typeof RpcError.RpcError)["Encoded"]`: use `instanceof` or `Predicate.isTagged`, and `RpcError.Encoded`.
  - The constructors take no second argument: the `Schema.MakeOptions` they took did nothing, since `new` already checked nothing.
  - `Err.schema` no longer takes a class that is a Schema: no error class of the package is one.

- [#73](https://github.com/maxencerb/ethect/pull/73) [`6f01957`](https://github.com/maxencerb/ethect/commit/6f01957ac0fb4cbb23b0782b696155a8394252e8) Thanks [@maxencerb](https://github.com/maxencerb)! - **A read alone through the default reader is 4x faster: reads issued together are collected in a microtask.** With no window, the reader no longer waits a turn of Effect's scheduler for more reads (`setImmediate` in Node, about 15 µs). It takes the reads issued before the program waits for anything, and they leave one microtask later. A read alone takes 5.6 µs instead of 23.4 µs, 1.2x a read with `Call.batching(false)`. No clock is read, and a read still leaves under a test clock.
  
  Reads issued together still merge into one `eth_call`: those of `Call.all`, of `Effect.all` and `Effect.forEach` with `concurrency`, of fibers forked one after the other, and of programs run with `Effect.runPromise` at once. **What changes:** a program that forks a fiber that reads, then reads itself, sends two requests. The fiber starts at the next turn of the scheduler, after the read of its parent has left. A window above 0 waits as it did.
  
  **The request of a read alone is a child of the reader's span**, with a window or without. The requests of a group are children of its readers' span when they share one, as when one caller forks its reads. Reads from several spans make requests with no parent, as before, and now with a link to each reader's span.
  
  A group of one call, and a piece of one call, no longer start a fiber of their own.

- [#70](https://github.com/maxencerb/ethect/pull/70) [`677e1f8`](https://github.com/maxencerb/ethect/commit/677e1f8f56cd41edc8685bd23325063e00bb2666) Thanks [@maxencerb](https://github.com/maxencerb)! - A program that only signs no longer ships what sends. The signer is two services: `Signer.Signer` signs messages and typed data, and `Signer.Sender` sends. A new module, `Signing`, builds the first alone.
  
  ```ts
  import { Effect } from "effect";
  import { type Eip1193, Signer, Signing } from "@ethect/core";
  
  declare const provider: Eip1193.Provider;
  
  const login = Signer.signMessage("Sign in to Example").pipe(Effect.provide(Signing.wallet(provider)));
  ```
  
  - `Signer.Signer` holds `accounts`, `signMessage` and `signTypedData`. `Signer.accounts`, `Signer.address`, `Signer.signMessage` and `Signer.signTypedData` need it.
  - `Signer.Sender` holds `accounts`, `capabilities`, `submit`, `status` and `signTransaction`. `Tx.plan`, `Tx.submit`, `Tx.wait` and `Tx.send` need it with a `Transport`, and so do `Signer.signTransaction` and `Signer.capabilities`. `Tx.simulate` and `Tx.receipt` need no signer. A send takes its sender from `Sender.accounts`: a signer of your own may send from another account than the one that signs messages.
  - `Signer.privateKey`, `fromSign`, `make`, `wallet`, `connected` and `all` keep their names and options, and provide both services. `TestSigner.layer` does too.
  - `Signing.privateKey(key)`, `Signing.fromSign(signer)`, `Signing.make(account)`, `Signing.wallet(provider, { onWrongChain })` and `Signing.connected({ onWrongChain })` provide `Signer.Signer` alone. `Signing.Account` is what `Signing.make` takes: an `address`, `signMessage` and `signTypedData`. The module is also at `@ethect/core/Signing`.
  - A program with a layer of `Signing` that sends does not compile: it still needs `Signer.Sender`. Nothing fails at run time because a service is missing.
  - One `Signer.signMessage` with a local key, bundled with rolldown: 144.9 kB minified with `Signing.privateKey`, 50.2 kB gzipped, instead of 197.6 kB and 68.5 kB. A program that sends grows by 230 to 260 bytes.
  
  What breaks:
  
  - A type that names what a send needs. `Effect<A, E, Signer.Signer | Transport.Transport>` for `Tx.send`, `Tx.plan`, `Tx.submit`, `Tx.wait`, `Signer.signTransaction` or `Signer.capabilities` is now `Effect<A, E, Signer.Sender | Transport.Transport>`. `yield* Signer.Signer` to call `submit`, `status`, `capabilities` or `signTransaction` is now `yield* Signer.Sender`.
  - A signer of your own made with `Layer.succeed(Signer.Signer)` and every member. It now provides two services: `accounts`, `signMessage` and `signTypedData` to `Signer.Signer`, and `accounts`, `capabilities`, `submit`, `status` and `signTransaction` to `Signer.Sender`, for example with `Layer.merge`. A signer that only signs provides the first alone.

### Patch Changes

- [#65](https://github.com/maxencerb/ethect/pull/65) [`def5979`](https://github.com/maxencerb/ethect/commit/def597963cbaa9da5c0943bd120c31ade0bfac85) Thanks [@maxencerb](https://github.com/maxencerb)! - ABI encoding takes 1.2 to 1.4 times less time, decoding 1.2 to 2.7 times less, and decoding logs twice less. A program sees the same values, the same bytes and the same failures with the same messages.
  
  - What encoding and decoding a type takes, its layout, is found once per type instead of at every value.
  - A type of `Abi`, and a struct, a tuple or an array made of them, is read in one pass: the layout decoder checks every bit, and what it reads is the value. A value to encode is checked in place, and the failure of one that is refused is worded as before. Measured: a `Position[1000]` result decoded in 0.32 ms instead of 0.86 ms, encoded in 0.70 ms instead of 0.93 ms; `(uint256,address)` encoded in 0.32 µs instead of 0.45 µs.
  - `Ev.decode` reads the topics of a log into one buffer instead of joining their hex, and builds the fields of an event in one object: 1.03 µs a log instead of 1.98 µs, faster than viem's `parseEventLogs`. A topic is read as one word: one that is not 32 bytes of hex makes the log no event of it, where a topic a byte short followed by one a byte long used to be read across the two.
  - ENS normalisation reads the code points of a name in a loop: ASCII names 1.45 times faster.

- [#75](https://github.com/maxencerb/ethect/pull/75) [`f28988e`](https://github.com/maxencerb/ethect/commit/f28988e9a4e105150364867982193b8249838f4d) Thanks [@maxencerb](https://github.com/maxencerb)! - **`Abi.FromJson<Json>` is exported: the contract `Abi.fromJson` gives for a JSON ABI of type `Json`.** A function of your own that takes an ABI and returns `Abi.fromJson(abi)` can now be exported from a program that emits its declarations. Before, TypeScript failed with TS2883, as the type could not be named.

- [#68](https://github.com/maxencerb/ethect/pull/68) [`df357bf`](https://github.com/maxencerb/ethect/commit/df357bf86c0489988623b5954874d8cf4280d97d) Thanks [@maxencerb](https://github.com/maxencerb)! - A method decodes its answer with a decoder read off its `result` schema, built on the first answer: 25 to 40% faster than Schema alone, to the same values with their keys in the same order. A block of 295 full transactions decodes in 0.84 ms instead of 1.25, 5,000 logs in 5.9 ms instead of 9.1. Subscriptions decode what they are pushed the same way.
  
  - Every check is the schema's own filter, and every transformation its own getter. An answer the decoder does not take is decoded by Schema, which makes the `CodecError` it made before. For an answer that fails, the transformations of the schema run twice.
  - It reads structs, arrays, unions, literals, strings, numbers, bigints, booleans, `null`, `undefined`, their checks and the transformations between them. A `result` schema with another node, such as a record, a class or a recursive schema, is decoded by Schema alone. That leaves traces, the transaction pool, `eth_simulateV1` and the wallet methods as they were.
  - A program that calls a method is 4.5 kB larger, 1.5 kB gzipped.

- [#67](https://github.com/maxencerb/ethect/pull/67) [`3720673`](https://github.com/maxencerb/ethect/commit/372067371ed4f65d985e69926976acc6a0abc27f) Thanks [@maxencerb](https://github.com/maxencerb)! - Answers decode faster, to the same values with their keys in the same order. A block of 295 full transactions decodes in 1.2 ms instead of 4.1, one EIP-7702 transaction in 14 µs instead of 57, 5,000 logs in 9.1 ms instead of 10.9.
  
  - `Transaction.schema` starts with a copy of each named type whose `type` is its literal on the wire (`"0x2"`), by which Effect's union goes straight to the one member: a transaction no longer decodes as each type before it. A type written with padding (`"0x02"`), no type and a type with no name are read by the six members as before. A transaction of a named type that fails is told what its copy says first, then what the six say, as before.
  - `Hex.schema`, `Hex.sized`, `Address.wireSchema` and `Quantity.schema` each check once. A value that fails decoding is told what it was told before, but with `errors: "all"` a string that does not start with `0x` gets one line less, the `Expected <filter>` of a check that went away. Encoding hex that starts with `0X` is told `Expected a 0x-prefixed hex string` instead of `Expected <filter>`. With `disableChecks`, `Quantity.schema` still reads hex only: `"12"` was read as 12, and `"0xzz"` was a defect.
  - `Address.make`, `Address.isAddress` and `Address.checksum` read an address in one pass, and a checksum is built from bytes: about a third faster where the checksum is not kept yet.
  - `Hex.concat` joins in a loop, and `Hex.toBytes` reads up to 64 bytes in place.

- [#63](https://github.com/maxencerb/ethect/pull/63) [`b0ce0f4`](https://github.com/maxencerb/ethect/commit/b0ce0f4edc523f1baff0e82aae548592ccce2539) Thanks [@maxencerb](https://github.com/maxencerb)! - Signing with `Signer.privateKey` is about four times faster, and serialising a transaction four to six times. Nothing a program sees changes: the same bytes, the same signatures, the same failures with the same messages.
  
  - `Signer.privateKey` no longer recovers its own signatures. The key its address was derived from signs, and the curve gives the parity with the signature, so the recovery that followed only found the address again, at three times the cost of signing. A signature from `Signer.make` or `Signer.fromSign` is still recovered: a device or a KMS on the wrong account fails with `"InvalidKey"` before a node sees the transaction. Measured: a message or typed data signed in 0.22 ms instead of 0.93 ms, and `Tx.submit` over a provider in 0.39 ms instead of 1.17 ms.
  - A transaction is hashed once to be signed: `Signer.fromSign` is given the digest the signer hashed instead of hashing it again, and the hash of a signed transaction is taken from its bytes instead of from its hex read back.
  - RLP measures a list, then writes it into one buffer; hex digits are read through a table; an integer is written through `toString(16)`. Serialising a transaction is within 1.03 to 1.18 times viem's time instead of 4.6 to 7.3, RLP is faster than viem's, and EIP-712 digests take 1.7 to 1.8 times less time than before.

## 0.1.0-alpha.3

### Minor Changes

- [#59](https://github.com/maxencerb/ethect/pull/59) [`47517b7`](https://github.com/maxencerb/ethect/commit/47517b740f211ca8b108e7795f9224301c487a68) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking: a transport is said for a chain.** `Transport.http(url)`, `Transport.webSocket(url)`, `Transport.ipc()` and `Transport.eip1193(provider)` no longer return a layer. Each returns a `Transport.Connector`: the way to reach a node, for a chain to come. A chain is piped into it, and `Transport.layer` makes the layer. A transport that was not told its chain does not compile where a layer is wanted.
  
  ```ts
  // before
  const Http = Transport.http(url);
  const Chains = Transport.chains({ 1: Transport.http(url), 8453: Transport.http(other) });
  const onBase = program.pipe(Transport.on(8453));
  
  // after
  import { base, mainnet } from "@ethect/core/chains";
  
  const Http = Transport.layer(mainnet.pipe(Transport.http(url)));
  const Chains = Transport.chains([mainnet.pipe(Transport.http(url)), base]);
  const onBase = program.pipe(Transport.on(base)); // or Transport.on(8453)
  ```
  
  - `Transport.layer(chain)` is the transport of an app on one chain. Its node is asked `eth_chainId` when the layer is built, and one on another chain fails it with `TransportUnknownChain`, which is now in the type of the layer: `Layer.orDie` removes it. A node that cannot be asked is not refused.
  - `Transport.chains` takes a list of chains in place of a record by chain id. Of two entries with one id, the last is the chain. `Transport.on` takes a chain or its id.
  - A chain given without a transport, `Transport.layer(mainnet)`, is asked over HTTP at its first public URL. A chain with neither fails with `TransportUnknownChain` when it is used.
  - A wallet on whatever chain its user chose is `Eip1193.layer(provider)`: what `Transport.eip1193(provider)` was. `Transport.eip1193(provider)` is now the connector, for a chain read through a wallet.
  - `Transport.fromLayer(layer)` makes a connector of a layer of your own: a transport you wrote, or the mock of a test.
  
  **Breaking: a chain is made with `Chain.make`.** It is plain data that pipes. `Chain.Chain` is a chain alone. Piped into a transport it is a `Transport.Connected`, which is no longer a `Chain.Chain`, and `Chain.Any` is either: a list of both kept in a variable, or mapped, still says what each transport needs. `rpcUrls` is `rpc: { http, webSocket? }`, and `explorer` is `explorers: [{ name, url }]`. It gains `blockTime`, `contracts` (`multicall3` and `ensUniversalResolver`, each `{ address, blockCreated }`), `testnet` and `sourceId`. `Connection.switchChain(chain)` offers a wallet the public URLs of the chain, never the transport it was piped into.
  
  `@ethect/core/chains` is a new entry point with ten chains ported from viem: `mainnet`, `sepolia`, `base`, `baseSepolia`, `optimism`, `optimismSepolia`, `arbitrum`, `arbitrumSepolia`, `polygon` and `anvil`. Each is a constant, so a program ships the chains it imports. `vp run @ethect/core#verify:chains` checks each deployment block against a public node: no code the block before, code at the block.
  
  The chain sets the defaults of its transport:
  
  - `contracts.multicall3` says where reads are merged, and from which block. The first merged read no longer finds it out: on a chain that names Multicall3 nothing is probed, and at a block before `blockCreated`, or on a chain that names none, the code is placed with the call from the start.
  - `blockTime` is how often `Block.watch` asks a transport that cannot push, before two blocks were seen. The parent of the first block is no longer read to measure it.
  - `Transport.chainId` and `Call.chainId` read the id from the chain, without a request.
  
  A transport provided without a chain, such as `Eip1193.layer(provider)`, finds these out by asking, as before.
  
  Several transports for one chain, as one:
  
  ```ts
  const Base = Transport.layer(
    base.pipe(
      Transport.fallback([
        Transport.http("https://base.example"),
        Transport.http("https://mainnet.base.org"),
      ]),
    ),
  );
  ```
  
  - `Transport.fallback(members, { when?, cooldown? })` asks the first member, and the next one when it fails as a node fails. `Transport.weighted([[member, weight], …], options?)` draws a member by weight, then falls back in order. `Transport.custom(members, route)` sends each request where `route` says, and is what the two others are written with.
  - `when` defaults to `Transport.isNodeFailure`: every `TransportError` but `Unserializable`, and the `RpcError` reasons `MethodNotFound`, `MethodNotSupported`, `LimitExceeded`, `ResourceUnavailable`, `InternalError` and `ExecutionTimeout`. A revert, bad params or a rejected transaction is the answer: no other member is asked.
  - A member that failed is asked after the others for `cooldown`, 30 seconds by default. It is still asked when no other answers.
  - Each member is asked `eth_chainId` before its first request. One on another chain serves nothing: its requests fail with a `TransportError` whose `cause` is a `TransportUnknownChain`, and no other member is asked.
  - A merged transport pushes when one member does. A subscription is held by the first member that can push, and moves to the next when its connection is lost.
  - They nest, and they pipe into a chain like any other. A program that names `Transport.fallback` ships neither `weighted` nor `custom`.
  
  A transport around another one:
  
  ```ts
  const limited = Transport.wrap({
    init: () => Semaphore.make(8),
    request: (request, next, { model: permits }) => permits.withPermits(1)(next(request)),
  });
  
  const Base = Transport.layer(base.pipe(Transport.http(url), limited, Transport.measured));
  ```
  
  - `Transport.wrap({ init?, request })` gives a wrap of the requests of a transport: it pipes after a transport, goes around the public URL of a chain that was given none, and composes with `flow` as one member of a merged transport. It stays the transport of its chain, and pushes when the transport it is around does.
  - `request(request, next, { chain, transport, model })` is given each request. It sends it on with `next`, changed or not, or answers it. It fails as a transport fails, and adds no failure type. `eth_subscribe` and `eth_unsubscribe` go through it.
  - `Transport.wrapSubscriptions({ init?, subscribe })` gives a wrap of what a transport pushes. `subscribe(params, next, { chain, transport, model })` is around each subscription: the stream of the times the node takes it, each with its `items`. On a transport that does not push it compiles, and nothing of it runs. It is a function of its own, so a program that wraps requests ships nothing of streams.
  - `init({ chain, transport })` gives an effect, run once for each transport when its layer is built: once for each chain, and once for each member of a merged transport. What it makes is the `model` that `request` and `subscribe` are told, and `undefined` without it. It runs in the scope of the layer. What it needs, and what `request` and `subscribe` need, is needed by the layer of the chain.
  - A wrap alone is no member of a merged transport: `Transport.fallback([Transport.http(url), logged])` does not compile. A member is `flow(Transport.http(url), logged)`.
  - `Transport.measured` is a wrap of the library, and is not on by default. Each request is a span named `transport` and its method, as `transport eth_call`, inside the span of the method. When it ends it updates `ethect_transport_requests` and `ethect_transport_duration`, with `outcome`: `ok`, `failure`, or `interrupted` for a request that was given up. One that failed is in `ethect_transport_failures` too, with `error` and `error.code`. The other attributes are `rpc.method`, `chain.id` and `transport`. Neither the URL nor the params are written.
  - `Transport.measuredSubscriptions` counts what a transport pushes, and is asked for on its own: `ethect_transport_subscriptions` counts each time a node takes a subscription, when it is made and again after each lost connection, and `ethect_transport_pushed` each item. The attributes are `kind`, the first param of `eth_subscribe`, `chain.id` and `transport`.
  - `Transport.metrics` holds the five metrics, for a program that reads them itself.
  
  One `Eth.getBalance` over HTTP, with its chain, is 160.9 kB minified and 53.8 kB gzipped, from 157.3 kB and 52.6 kB. `Transport.fallback` over two URLs adds 12.9 kB, 4.7 kB gzipped. Around `Transport.http`, a wrap adds 1.1 kB, 0.4 kB gzipped, and `Transport.measured` 6.1 kB, 2.2 kB gzipped. A `Transport.wrapSubscriptions` adds 10.1 kB, 3.6 kB gzipped, and `Transport.measuredSubscriptions` 14.4 kB, 5.1 kB gzipped: most of it is what follows subscriptions, which a WebSocket already ships. A program that names none of them ships none.

## 0.1.0-alpha.2

### Minor Changes

- [#57](https://github.com/maxencerb/ethect/pull/57) [`c5a657d`](https://github.com/maxencerb/ethect/commit/c5a657dc563000e310367de371aff5b74e0fd20a) Thanks [@maxencerb](https://github.com/maxencerb)! - A guide, "Errors across a boundary": the failures of a read and of a deposit declared as Schemas, written as JSON on a server and read back in a browser as their classes, matched by tag and by reason, with an effect/ui query and command. It says what each `cause` becomes after a trip, how a revert lists the errors of its calls with `Tx.Reverted.schema(Err.of(calls))`, and how a server keeps its node's URL out of what crosses: read it with `Config.Redacted`.

- [#52](https://github.com/maxencerb/ethect/pull/52) [`f288304`](https://github.com/maxencerb/ethect/commit/f288304bdfaf535427713c8d30ede3fc20b883cb) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.pendingSchema` is the schema of a `Tx.Pending`, for a pending in data of one's own: a field of the arguments of a command, of a message, of the state of a store. A framework that keeps all of it as encoded data, such as `effect/ui`, takes it as any other field: `Schema.Struct({ pending: Tx.pendingSchema })`.
  
  - It decodes to a `Tx.Pending`, and encodes to plain JSON data: each `bigint` a hex quantity, each address in its EIP-55 form, the nonces and the chain id as numbers. `Tx.pendingSchema.Encoded` is the type of that data, and `Tx.pendingSchema` the type of the schema, so a program that exports something built from it compiles with `declaration: true`.
  - Decoding reads what `Tx.fromJson` reads: an address in any case, and a pending stored before it held its fees. Data that is no pending fails with a `SchemaError`. A key set to `undefined` in a pending, which a program without `exactOptionalPropertyTypes` may write, is encoded as an absent key.
  - `Tx.toJson` and `Tx.fromJson` go through it. What `Tx.toJson` writes is unchanged for every pending a signer gives, and it still cannot fail: a pending the schema refuses, such as one with a chain id that is no count, is written as it is, and `Tx.fromJson` reads none from it. Its keys are written in the order of the fields of `Tx.Transactions` and `Tx.Handle`, the order every signer builds a pending in, and a key no pending has is left out.

- [#54](https://github.com/maxencerb/ethect/pull/54) [`20753e5`](https://github.com/maxencerb/ethect/commit/20753e5b70e2813c4e38bd7251d7217e03af21f1) Thanks [@maxencerb](https://github.com/maxencerb)! - **Breaking: two tags are renamed.** `Signer.Rejected` is tagged `"SignerRejected"`, and `Transport.UnknownChain` is tagged `"TransportUnknownChain"`: every tag is now the module's name, then the export's. They were `"Rejected"` and `"UnknownChain"`. The export names are unchanged, and the classes are named after their tags. A `catchTag("Rejected", …)`, a `Match.tag("UnknownChain", …)` or a `Rejected:` key of `catchTags` no longer compiles: write the new tag. `SignerError`'s reason `"UnknownChain"` is unchanged.
  
  The errors that hold plain data are classes that are their own Schema: `AbiError.AbiError`, `Revert.Reason`, `Revert.Panic`, `Revert.Unknown`, `Tx.Dropped`, `Tx.Unsupported`, `Signer.Rejected`, `Transport.UnknownChain` and `Ens.Error`. An app can declare them in the failure of a query or of a command (`Schema.Union([Signer.Rejected, Tx.Dropped])`), and they cross a server and a browser, or a message log, as their tag and their fields. Read back, each is an instance of its class: `instanceof`, `catchTag`, `yield*`, `Equal` and `Cause.pretty` behave as before, and a message that is a getter, such as a panic's, is made again from the fields.
  
  - `new` checks nothing: each constructor passes `disableChecks: true`, so with fields of their types it never throws, as the `Data` classes never did. Decoding checks.
  - `Tx.Dropped`'s receipts are written as a node writes them, with `Receipt.schema`: quantities in hex, addresses in EIP-55. An address is read in any case.
  - Keys are listed in another order: `_tag` first, then the fields. `JSON.stringify` of an error follows.
  - `Address.InvalidAddressError` and `Hex.InvalidHexError` stay `Data` classes: they are what parsing a person's input fails with, and a program that only parses ships nothing of Schema. `Signature.Error` stays one too, as do the other errors of signing: no function of `Signer` or `Tx` fails with them. `AnvilError` stays `Data` too.

- [#53](https://github.com/maxencerb/ethect/pull/53) [`b6fda10`](https://github.com/maxencerb/ethect/commit/b6fda10a8025ccc14af4413da55a3b7300c42821) Thanks [@maxencerb](https://github.com/maxencerb)! - In the built files, the base of a class is wrapped in a function that is called at once and marked pure: `class X extends (/* @__PURE__ */ (() => Base(…))())`. A bundler drops a class nobody uses with everything its base reads. Marked as it was, the call of the base still had its arguments evaluated, and an argument such as `Schema.String` reads a property of an imported namespace, which a bundler keeps with the module it comes from. So an error class that is its own Schema, defined beside a constant, would have shipped Schema with the constant. Every program bundles to the same bytes as before.

- [#56](https://github.com/maxencerb/ethect/pull/56) [`e076ac1`](https://github.com/maxencerb/ethect/commit/e076ac1d5adcb07222a1e937d71c17abc101e3cf) Thanks [@maxencerb](https://github.com/maxencerb)! - Custom errors, `Tx.Reverted` and `Tx.Partial` are classes that are their own Schema. Declared in the failure of a command, a revert crosses a wire with its reason, read back as an instance of its class: `Effect.catchReason("TxReverted", "ERC4626ExceededMaxDeposit", …)` matches it on either side.
  
  - `Err.make` gives an `Err.Class<Name, F>`: the class and its Schema. A field is written by its Solidity type: in JSON, through `Schema.toCodecJson`, an integer is a decimal string and an `address` is in EIP-55, however deep in a list or a struct. Read back, an address is taken in any case. Reading checks every field.
  - A field named `_tag` is dropped: the tag is the error's name.
  - `Tx.Reverted.schema(errors)` gives a `Tx.RevertedSchema<E>`: the Schema of a revert whose reason is one of `errors`, or a plain `Revert`. `Tx.Reverted` alone lists no error. A custom error the list does not name is written as a `Revert.Unknown`, with the revert data it was read from, which `Err.decode` reads back. The `cause` is written as an `RpcError`, the receipts as a node writes them.
  - `Err.of(calls)` gives `ReadonlyArray<Err.Declared<E>>`, classes that are their Schema: `Tx.Reverted.schema(Err.of(calls))`.
  - The `sent` of a `Tx.Partial` is written as `Tx.pendingSchema` writes a pending. A `Tx.Handle` is not read as `sent`.
  - New types: `Err.Class`, `Err.Instance`, `Err.Listed`, `Err.Declared`, `Tx.RevertedSchema`, `Tx.RevertedEncoded` and `Tx.ReasonEncoded`.
  - `new` checks nothing: with fields of their types, it never throws.

- [#55](https://github.com/maxencerb/ethect/pull/55) [`872bb4b`](https://github.com/maxencerb/ethect/commit/872bb4b7d5f708f736bd2a127b0f221bb0230c30) Thanks [@maxencerb](https://github.com/maxencerb)! - The errors of a node or a wallet are classes that are their own Schema: `RpcError.RpcError`, `TransportError.TransportError`, `CodecError.CodecError` and `Signer.Error`. `Transport.Error` and `Call.Error` are now values too: the Schema of the type of the same name, to declare in the failure of a query or of a command (`Schema.Union([Call.Error, Transport.UnknownChain])`). Read back, each error is an instance of its class, and `Effect.catchReason` matches its `reason` on either side.
  
  - What a node or a wallet sent is written as JSON: the `data` of an `RpcError`, the `value` of a `CodecError`, the `body` of a `MalformedResponse`. A `bigint` from a provider in the page is written as hex, and an `Error` as its `name` and its `message`.
  - The `cause` of a `TransportError` is never written, and is absent once read: it is the HTTP client's or the socket's own error, which holds the URL. Over a `Redacted` URL, nothing of the URL is in what is written.
  - The `cause` of a `CodecError` is written as the name and the message of the `Schema.SchemaError`, and read back as an `Error` with both. Its type is now `Error`, which holds on both sides. The error's message reads the same after a trip.
  - The `cause` of a `Signer.Error` is written as its own class, an `RpcError` or a `CodecError`.
  - `RpcError.fromWire` leaves out `data` when the node sent none, as JSON does. A revert without data reads back with `reason.data` `undefined`.
  - `new` checks nothing: with fields of their types, it never throws. Decoding checks.
  - A program with no Schema class of its own grows by about 7.5 kB minified, 2.3 kB gzipped: one `Eth.getBalance` over HTTP is 157.3 kB, from 149.8 kB.

## 0.1.0-alpha.1

### Minor Changes

- [#50](https://github.com/maxencerb/ethect/pull/50) [`1d512ef`](https://github.com/maxencerb/ethect/commit/1d512ef54e1276507df93c024ad9dbd276bb2a6a) Thanks [@maxencerb](https://github.com/maxencerb)! - Every address ethect writes is in its EIP-55 form, and an `Address` stays lowercase in memory. Ambire keeps the state of each account under its checksummed address and looks it up as a string: asked `wallet_getCapabilities` for an account in lowercase, it answered that the account does not exist, so a plan of two calls was two steps.
  
  - `Address.wireSchema` and `Address.schema` encode to EIP-55. Every request built from a schema, to a node or a wallet, sends its addresses checksummed: params, filters, transaction requests, `wallet_sendCalls`, signing requests and the keys of a state override. ABI-encoded addresses are bytes, and are unchanged.
  - `Tx.toJson`, `Connection.toJson` and `Connection.toCookie` write their addresses in EIP-55, and so does the typed data `Signer.wallet` sends with `eth_signTypedData_v4`, in structs and arrays alike.
  - Reading is unchanged: an address in any case is read as its lowercase `Address`, and the case of a wire value is not checked as a checksum. A cookie or a `Tx.toJson` text stored in lowercase before still reads.
  - The last 8,192 checksums are kept, the oldest dropped first: an address written again costs one `Map` lookup instead of a keccak. `Address.checksum` uses them too.
  - A test that compares the params of a request with lowercase addresses now sees them checksummed: compare with `Address.checksum(address)`.

- [#48](https://github.com/maxencerb/ethect/pull/48) [`2e500d7`](https://github.com/maxencerb/ethect/commit/2e500d76a5d403c11bffbd418d41d6de385aab46) Thanks [@maxencerb](https://github.com/maxencerb)! - Plans and waits hold up with real wallets. A locked wallet that never answered `wallet_getCapabilities` left `Tx.plan` waiting without end, a batch wait ended at the first status it could not read although the transaction hashes were known, and over HTTP the first poll for a new block came after 4 s whatever the chain.
  
  - `Signer.wallet` and `Signer.connected` take `capabilitiesRequestTimeout`, 3 seconds by default: how long `capabilities` waits for `wallet_getCapabilities`. With no answer by then, it gives no capability, so a plan of several calls is one step per call and `batch: "atomic"` fails with `Tx.Unsupported` `"atomic"`. The ask is not stopped: its answer is kept when it comes, and the next plan uses it.
  - Capabilities are kept per account and chain for the session, and forgotten on `accountsChanged` only: `chainChanged`, which `onWrongChain: "switch"` causes before a send, forgets nothing. Every chain of an answer is kept, not only the one asked. A second ask for the same account and chain, while one is out, waits for that one.
  - `capabilities` fails only on 4100, 4900 and 4901. Any other error of the wallet (a refusal, an account it does not find, an answer that does not read) is no capability, not kept, and logged at the Debug level.
  - `Tx.isOutcome(error)`: whether a failure of a wait says how it ended, `Tx.Reverted` or `Tx.Dropped`. Anything else means nobody could tell, and waiting again may see the transactions mined.
  - `Tx.wait` on a handle asks a signer that could not say where it stands again at the next head, the first answer included, and fails with that failure at the third in a row. `"UnknownBatch"` still fails at once.
  - `Block.watch` over a transport that cannot push reads the parent of the first block once, under the `"auto"` interval: the pace is half the block time from the first pause, 1 s on a chain of 2 s blocks.

- [#47](https://github.com/maxencerb/ethect/pull/47) [`93ddaec`](https://github.com/maxencerb/ethect/commit/93ddaecdbfc4bb762bc31e05e35d07860cfadb50) Thanks [@maxencerb](https://github.com/maxencerb)! - ethect reads what a wallet means whenever it is unambiguous, and keeps the answer on the failure when it is not. A wallet that answered `wallet_getCallsStatus` off the shape EIP-5792 gives (Ambire: an `id` that is an object, no `chainId`, a block number as a JSON number) made `Tx.wait` fail on a batch that was already mined.
  
  - `CallsStatus.schema` reads EIP-5792 v1's `"PENDING"` and `"CONFIRMED"` as 100 and 200, and a receipt's `blockNumber` and `gasUsed` as hex or as JSON numbers. `receipts` is always a list, empty when the wallet sends none. `id` and `chainId` are optional: kept when they are in the shape EIP-5792 gives, left out otherwise, and never a failure. Only an answer without a `status`, or a receipt without a 32-byte `transactionHash`, is refused. Encoding still writes what EIP-5792 writes.
  - In every wire schema, a key set to `undefined`, which only a provider in the page can send, decodes as an absent key. Decoded types are unchanged, and nothing is encoded as `undefined`. The `Encoded` type of such a field includes `undefined`, and `Method.optional` names it as `Method.nullish` names a nullable one.
  - `CodecError` has a `value`: the params or the result that failed, as they were. It stays out of the message. A `CodecError` built by hand needs one.
  - `SignerError.cause` is `RpcError | CodecError`. A wallet's answer that cannot be read keeps its `CodecError` as the cause, where it was dropped, and the message names the method: "The wallet answered wallet_getCallsStatus in a shape EIP-5792 does not allow: …". Code that reads `cause.code` checks `cause._tag === "RpcError"` first.
  - `Transport.eip1193`, and with it every wallet signer and connection, logs each request at the Debug level: its method as the message, and `ms`, `params`, and the raw `answer`, `error` or `interrupted` as annotations. Wallet requests never show in a browser's Network tab: `Effect.provideService(References.MinimumLogLevel, "Debug")` shows them. Nothing is logged at the default level.
  - `TestWallet` answers `wallet_getCallsStatus` with `receipts: []` while a batch is pending or dropped.

- [#45](https://github.com/maxencerb/ethect/pull/45) [`6690069`](https://github.com/maxencerb/ethect/commit/6690069d8cae9597224e6bc4fb234c73aaa898cc) Thanks [@maxencerb](https://github.com/maxencerb)! - The tags of `Revert` are the module's name, then the export's, as those of `Tx` are: `Revert.Reason` is `"RevertReason"`, `Revert.Panic` is `"RevertPanic"` and `Revert.Unknown` is `"RevertUnknown"`. They were `"Revert"`, `"Panic"` and `"UnknownRevert"`, and a match on those no longer compiles. The classes are named after their tags, which error unions print.

- [#51](https://github.com/maxencerb/ethect/pull/51) [`d2f8656`](https://github.com/maxencerb/ethect/commit/d2f865683f2c7d8e97be1b8361499bc0db4c2aa2) Thanks [@maxencerb](https://github.com/maxencerb)! - `TestWallet` answers as real wallets do, read in their source, so an app can be tested against the wallets its users have and not only against EIP-5792 as it is written.
  
  - `TestWallet.make` takes `like`, one of `TestWallet.profiles`: `ambire` (accounts looked up by their checksummed address alone, every chain answered, ids `Transaction:<hash>`, statuses off the shape EIP-5792 gives, 200 for a reverted batch, a status looked up under the chain and account of now), `metamask` (on a chain missing from its EIP-7702 list, 5710 for several calls, and the chain left out of `wallet_getCapabilities`; the list is `eip7702`, so `{ ...TestWallet.profiles.metamask, eip7702: [31337] }` batches on anvil), `rainbow` (`from` required, -32004 for an account it cannot delegate) and `rabby` (-32601 for the three methods of EIP-5792, as Brave and Frame). Each profile is a `TestWallet.Profile`: a tag, the release read, and the links to the lines its behaviour was read in.
  - `TestWallet.make` takes `silent`: methods the wallet takes and does not answer, as a locked wallet waits for its password. `wallet.unlock` answers them, and every request after.

### Patch Changes

- [#46](https://github.com/maxencerb/ethect/pull/46) [`05d81c8`](https://github.com/maxencerb/ethect/commit/05d81c83f13ca588c9d80ea42b3e6dc4175ba9c0) Thanks [@maxencerb](https://github.com/maxencerb)! - `Tx.simulate` no longer reports a false revert for a sender that has code: a contract, a smart account, or an account that delegates (EIP-7702). The executor took the place of that code, so a call that reached back to the sender (a callback, an ERC-1271 check, a vault that supplies into the sender) reverted without data where the transaction succeeds. With no method named, the sender's code is now asked with `eth_getCode`, together with the executor's call (one HTTP batch when batching is on, so an account waits for no request more). A sender with code runs with `eth_simulateV1`, and a node without it fails with `Tx.Unsupported` `"simulation"`. A state override that gives the sender code is taken for its code. `method: "override"` named behaves as before, and its documentation says what it cannot do.

## 0.1.0-alpha.0

### Minor Changes

- [#38](https://github.com/maxencerb/ethect/pull/38) [`28fd5a8`](https://github.com/maxencerb/ethect/commit/28fd5a89456f0831f5f106f68bc81b6ae19185a4) Thanks [@maxencerb](https://github.com/maxencerb)! - The first alpha. A viem alternative built on Effect: contracts, calls, transactions, events and wallets, on typed JSON-RPC over HTTP, WebSocket, IPC and EIP-1193.
