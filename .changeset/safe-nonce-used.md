---
"@ethect/core": minor
---

**`Safe.status` and `SafeApp.status` have a state more, `NonceUsed`**: the Safe has used the nonce of the transaction, and
the node does not say yet with what. It said `Confirming` for ten blocks, so a program asked owners to
sign a payment that could never run, while `Safe.waiting` had left it out.

What breaks: a `switch` over the `_tag` of a `Safe.Status` needs the case.

```ts
case "NonceUsed":
  return "The Safe did something: looking whether it was this";
```

Nobody has to sign. `Executed`, `Failed` or `Replaced` follows: do not pay again before.
