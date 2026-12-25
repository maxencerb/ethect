---
"@ethect/core": patch
---

**A transaction that a wallet saw revert in a block is no longer said to be unsent.** Wallets that wait for the receipt, as those made with ethers or web3.js, and Hardhat, which mines before it answers, say that it reverted. `Tx.submit` and `Tx.send` failed with `Tx.Reverted`, as for a call that was never sent. They now fail with `Tx.Lost`, reason `Unanswered`.

The answers of wallets built on version 6 of MetaMask's error package are read. A person who refuses, or an account with no funds, came as a `Tx.Lost`: they are a `Signer.Rejected` and `Signer.Error` `InsufficientFunds`.
