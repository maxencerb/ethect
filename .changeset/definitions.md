---
"@ethect/core": minor
---

**A function, an error or a deployment is defined in one call, and what a function returns has one key: `outputs`.**

**What breaks**

Install `effect` 4.2.2 or later first: it is the version the package asks for.

| Before | Now |
| --- | --- |
| `Fn.view()("totalSupply", { inputs: [], output: Abi.uint256 })` | `Fn.view("totalSupply", { outputs: Abi.uint256 })` |
| `Fn.encode(call.data)` | `Fn.encodeCall(call.data)` |
| `Fn.decode(Erc20.balanceOf, data)` | `Fn.decodeOutput(Erc20.balanceOf, data)` |
| `Fn.is(value)`, `Ev.is(value)`, `Err.is(value)` | `Fn.isFn(value)`, `Ev.isEv(value)`, `Err.isErr(value)` |
| `Abi.oneOf(Abi.string, Abi.bytes32)` | `Abi.oneOf([Abi.string, Abi.bytes32])` |
| `AbiError.AbiError`, and the entry point `@ethect/core/AbiError` | `Abi.Error`, from `@ethect/core/Abi`. The tag is still `"AbiError"` |
| `Err.Class<"TooMuch", { asked: typeof Abi.uint256 }>`, and so for `Err.Instance` | `Err.Class<"TooMuch", { readonly asked: bigint }>` |

`output` is gone everywhere, also after names: `Fn.view<[owner: Address.Address]>()("balanceOf", { inputs: [Abi.address], outputs: Abi.uint256 })`.

A function of yours that builds an error of any class spreads the arguments, since an error with no fields has none:

```ts
// before
const build = <N extends string, F extends Abi.Fields>(
  C: Err.Class<N, F>,
  value: ConstructorParameters<Err.Class<N, F>>[0],
) => new C(value);

// now
const build = <N extends string, V>(
  C: Err.Class<N, V>,
  ...value: ConstructorParameters<Err.Class<N, V>>
) => new C(...value);
```

**New**

- **[`outputs`](https://ethect.dev/reference/fn/view/)** takes a type, types by name, or a list of types.

  ```ts
  Fn.view("totalSupply", { outputs: Abi.uint256 }); // bigint
  Fn.view("getReserves", { outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112 } }); // { reserve0, reserve1 }
  Fn.view("getSlot", { outputs: [Abi.uint160, Abi.int24] }); // readonly [bigint, number]
  ```

- **[`Deploy.make(bytecode, { inputs: [Abi.address] })`](https://ethect.dev/reference/deploy/)** defines a deployment in one call. Without arguments, `Deploy.make(bytecode)` is enough.
- **[`Err.make("Paused")`](https://ethect.dev/reference/err/make/)** and **[`Ev.make("Ping")`](https://ethect.dev/reference/ev/make/)** define an error and an event with no fields.
- **[`Abi.decodeResult`](https://ethect.dev/reference/abi/decode/)** and **[`Abi.encodePackedResult`](https://ethect.dev/reference/abi/encode-packed/)** give a `Result`, for code that is no effect.
- **The editor says more.** A call such as `Erc20(usdc).approve(…)` says what it does, a custom error shows its values, and a method names its types.

**Repaired**

- With two copies of the package in one program, `Erc20(token).transfer("0xnope", 1n)` was encoded as a transfer to the zero address. It is an `AbiError`.
- A deployment that reverts without data says what to look at: the creation bytecode, or ether for a constructor that takes none.
- A bytecode with a space or a line break at its end, or the object a compiler writes around it, is refused with a message that says so.
- `bytes` of 5 kB and more encode in a tenth of the time on Node 26, and arrays of structs in two thirds. Node 24 gains up to 20 %.
- A page that signs with a wallet is 1.7 kB smaller, gzipped, and one that reads a contract 0.2 kB: definitions nobody uses are left out.
- A program starts faster: the hash of a signature is taken when it is first asked for. `console.log` of a function shows its `selector` as a getter.
- An answer dropped with `Cache.invalidate` on the memory of `Call.cacheOf` could come back, from a read that was on its way.
