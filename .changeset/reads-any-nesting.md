---
"@ethect/core": minor
---

`Call.all` takes lists and records of calls nested as you like, and `mode: "result"` keeps the shape as well

```ts
// before: two lists, put together by hand
Call.all({
  symbols: tokens.map((token) => Erc20(token).symbol()),
  units: tokens.map((token) => Erc20(token).balanceOf(me)),
});

// after: one row per token
Call.all(
  tokens.map((token) => ({
    symbol: Erc20(token).symbol(),
    units: Erc20(token).balanceOf(me),
  })),
);
```

`Call.Calls` is what it takes. `Call.Answers`, `Call.Outcomes` and `Call.Failures` say what it gives and fails with, for a function of your own over any calls. Given bare, `Effect.flatMap(Call.all)` keeps its types.

What the types refuse, and a cast let through, dies with a message that says where it is.
