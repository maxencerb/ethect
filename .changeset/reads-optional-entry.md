---
"@ethect/core": minor
---

`Call.all` takes `undefined` in the place of a call that is not asked, and gives it back

```ts
// before
Call.all({
  supply: token.totalSupply(),
  ...(user ? { mine: token.balanceOf(user) } : {}),
});

// after: mine is `bigint | undefined`
Call.all({
  supply: token.totalSupply(),
  mine: user && token.balanceOf(user),
});
```

In a list and in `mode: "result"` too. `null` and `false` do not compile.
