---
"@ethect/core": minor
---

`TestWallet` answers as real wallets do, read in their source, so an app can be tested against the wallets its users have and not only against EIP-5792 as it is written.

- `TestWallet.make` takes `like`, one of `TestWallet.profiles`: `ambire` (accounts looked up by their checksummed address alone, every chain answered, ids `Transaction:<hash>`, statuses off the shape EIP-5792 gives, 200 for a reverted batch, a status looked up under the chain and account of now), `metamask` (on a chain missing from its EIP-7702 list, 5710 for several calls, and the chain left out of `wallet_getCapabilities`; the list is `eip7702`, so `{ ...TestWallet.profiles.metamask, eip7702: [31337] }` batches on anvil), `rainbow` (`from` required, -32004 for an account it cannot delegate) and `rabby` (-32601 for the three methods of EIP-5792, as Brave and Frame). Each profile is a `TestWallet.Profile`: a tag, the release read, and the links to the lines its behaviour was read in.
- `TestWallet.make` takes `silent`: methods the wallet takes and does not answer, as a locked wallet waits for its password. `wallet.unlock` answers them, and every request after.
