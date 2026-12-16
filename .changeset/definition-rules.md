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

- `sideEffects: false` in `Fn.rules` and `Contract.rules`, on a nonpayable function only: its call is a read from then on, an effect batched, merged and kept like a view's. Its type says `"view"`, and so does its `mutability`; that its ABI says nonpayable stays in its rules. A function not named stays a write. A view, a pure or a payable function does not take the field, and a nonpayable function without it takes no read rule.
- `gas` in `Fn.rules`, `Contract.rules`, and on `Fn.view` and `Fn.pure`: the most gas one call takes. `Call.batching({ maxGas })` bounds what one request holds, 50,000,000 by default, Geth's `--rpc.gascap`: 100 calls at 500,000. A call that says none counts for 0. A call heavier than `maxGas` leaves alone. `gas` is never sent: it weighs the call, and `Call.gas` still sets the `gas` of an `eth_call`. `Call.direct` counts nothing.
- `gas` and `sideEffects: false` say nothing of the cache: a function that says only these is read past the cache, as one that says nothing.
- `Fn.optional(fn)`: the answer is an `Option`. `None` when the contract reverts with no data or answers no bytes, as an address without the function does, or one with no code yet; a revert with data is still the function's failure. It is a function of its own, with the rules of `fn` in a rules object of its own: its answers are kept apart from those of `fn`. A duration keeps a `Some`, never a `None`, so an address with no code yet is asked again; a rule `(exit) => …` is given the `Option` and decides for both. Kept in a store, a `None` is `0x`.
- `Abi.oneOf(...types)`: a type that decodes with the first of its types the bytes fit, and encodes with the first; its Solidity type, in a signature, is the first's. The types take the same room among the values around them: `Abi.oneOf(Abi.uint256, Abi.tuple([Abi.uint256, Abi.uint256]))` is refused when it is used. It is read in its place among the values of a call, and as each item of an array. A struct or a tuple that holds it is laid out as with the first type. Erc20 reads text in 32 bytes with a type that is not exported.
- `Fn.firstOf(functions, { ask, cache })`: several functions that give the same information, read as one, called with the arguments they all take (type-checked), its answer the union of theirs. `ask: "together"`, the default, asks them all in one request; `"inTurn"` asks the next only after one gives no answer. A revert, or an answer that does not decode, moves on; a failure of the node fails the read. When none answers, the read fails with the last one's failure. The one that answered at an address is remembered, per chain or per transport as its memory is, and asked alone later; when it no longer answers, all are asked again. A memory is always made for it, with no `cache` too: it keeps no answer then, and a read on its way is shared. Its answers stay out of the store: its key is its first function's, and its answer can be another's, so no store is asked or written for it, whatever `Call.caching` and `Call.rule` say. The functions it asks are asked past their caches.
- `Fn.optional` and `Fn.firstOf` ship only in a program that names them.

Sizes, minified with rolldown, beside the version before:

- Every program that reads grows 0.36 kB: the gas the cut counts, and how the read path asks a function that says how. `abi` grows 77 bytes.
- A program that imports `Erc20` grows 0.95 kB more: `Abi.oneOf`, and the 32-byte text of `symbol` and `name`.
- `Fn.optional` adds 0.36 kB to a program that uses it, `Fn.firstOf` 1.4 kB.
