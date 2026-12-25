---
"@ethect/core": patch
"@ethect/walletconnect": patch
---

**An editor says what a function is for where it is called.** The hover was the type alone for `Abi.encode`, `Abi.decode`, `Fn.view` and the three beside it, `Ev.decode`, `Deploy.make`, `Chain.make` and `SignOnly.make`, and for each function of a standard contract, at an address or not:

```ts
Erc20(usdc).approve(spender, amount);
//          ^ Lets `spender` move up to `value` of the sender's tokens. It takes the place of the amount before.
```

The same for each type of `@ethect/core/rpc`, and for the options and states that had no sentence.
