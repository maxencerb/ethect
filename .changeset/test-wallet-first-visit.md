---
"@ethect/core": patch
---

**Breaking:** a `TestWallet` starts as on a first visit: the page has no account until it connects. It had one before, so a page that forgot to connect paid in its test, and failed for each new person.

```ts
TestWallet.make({ accounts }); // before: the page was connected already
TestWallet.make({ accounts, permitted: true }); // after, for a page that was connected before

TestWallet.make({ accounts, permitted: false }); // before: a first visit
TestWallet.make({ accounts }); // after
```

A test of a page that calls `Connection.connect` stays as it is, and `approve` is now asked about the connection too. So it is with `TestCoinbase`.
