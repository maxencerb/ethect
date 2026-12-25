---
"@ethect/core": patch
---

**A transaction that a wallet saw revert in a block is no longer said to be unsent.** Some wallets wait for the receipt, and Hardhat and Ganache mine before they answer: they say that it reverted. `Tx.submit` and `Tx.send` failed with `Tx.Reverted`, as for a call that was never sent. They now fail with `Tx.Lost`, reason `Unanswered`. It is read in the words of ethers, viem and web3.js, and in the hash beside the data of the revert.

The answers of wallets built on version 6 of MetaMask's error package are read. A person who refuses, or an account with no funds, came as a `Tx.Lost`: they are a `Signer.Rejected` and `Signer.Error` `InsufficientFunds`. The revert of an estimate holds the data of the contract's error.
