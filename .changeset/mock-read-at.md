---
"@ethect/core": minor
---

**Breaking:** `MockProvider.read` is told which contract answers, with `at`. It answered for every contract that has the function, so a test of a program that read the wrong token passed.

```ts
MockProvider.read(Erc20.balanceOf, () => Effect.succeed(7n)); // before
MockProvider.read(Erc20.balanceOf, () => Effect.succeed(7n), { at: USDC }); // after
MockProvider.read(Erc20.balanceOf, () => Effect.succeed(7n), { at: "any" }); // as it was
```
