---
"@ethect/core": patch
---

**A batch of `TestWallet` reverts with the error of the call that failed.** It reverted with the index of the call in 32 bytes, then that error, which no wallet does: `Tx.wait` gave a `Revert.Unknown` where it gives the declared error with a real one. MetaMask and Ambire revert with the error as it is, and `TestWallet` and `TestSigner` now do too. An estimate of `TestSigner` still says which call would fail.
