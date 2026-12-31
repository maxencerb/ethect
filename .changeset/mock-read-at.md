---
"@ethect/core": minor
---

**Breaking:** `MockProvider.read` is always told which contract answers, with `at`. Without this option it answered for every contract that has the function, so a test of a program that read the wrong token passed.

```ts
MockProvider.read(Erc20.balanceOf, () => Effect.succeed(7n)); // before
MockProvider.read(Erc20.balanceOf, () => Effect.succeed(7n), { at: USDC }); // after
MockProvider.read(Erc20.balanceOf, () => Effect.succeed(7n), { at: "any" }); // as it was
```
