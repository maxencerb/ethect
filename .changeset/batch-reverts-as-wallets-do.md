---
"@ethect/core": patch
---

**A batch of `TestWallet` reverts with the error of the call that failed.** It put the index of the call before that error, which no wallet does, so `Tx.wait` gave a `Revert.Unknown`. It now gives the declared error, and a test that expected `Revert.Unknown` changes. MetaMask itself gives no receipt for a batch that reverted: there, `Tx.wait` still gives a `Revert.Unknown`. An estimate of `TestSigner` still says which call would fail.
