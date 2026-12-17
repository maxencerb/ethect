---
"@ethect/core": minor
---

**A definition says more than how long its answer holds: that a nonpayable function has no side effects, the gas one call takes, that its answer may be missing, that it comes in several shapes or from several functions.**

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
