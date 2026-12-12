---
"@ethect/core": patch
---

**`Abi.FromJson<Json>` is exported: the contract `Abi.fromJson` gives for a JSON ABI of type `Json`.** A function of your own that takes an ABI and returns `Abi.fromJson(abi)` can now be exported from a program that emits its declarations. Before, TypeScript failed with TS2883, as the type could not be named.
