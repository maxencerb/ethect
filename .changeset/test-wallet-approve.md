---
"@ethect/core": patch
---

An assertion that does not hold in the `approve` of a `TestWallet` fails the test. The wallet refused the request, and a page that shows any refusal as "Not sent" passed.
