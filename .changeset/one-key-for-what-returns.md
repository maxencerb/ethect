---
"@ethect/core": minor
---

**Breaking:** what a function returns is written under one key, `outputs`: a type, types by name, or a list of types. `output` is gone, and TypeScript names `outputs` where it is still written.

```ts
// before
Fn.view("totalSupply", { output: Abi.uint256 });
Fn.view("getReserves", { outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112 } });

// after
Fn.view("totalSupply", { outputs: Abi.uint256 }); // bigint
Fn.view("getReserves", { outputs: { reserve0: Abi.uint112, reserve1: Abi.uint112 } }); // { reserve0, reserve1 }
Fn.view("getSlot", { outputs: [Abi.uint160, Abi.int24] }); // readonly [bigint, number]
```

A struct is a type, so `outputs: Abi.struct({ … })` reads one value, and `outputs: { … }` reads several.
