---
"@ethect/core": patch
---

**`Signer.connected` asks the wallet for the accounts it shares, and no other.** A program read `Signer.address`, its user changed account in the wallet, and the payment went out with the address read before. A wallet that does not read the `from` of a request paid from the account it was on. It now fails with `Signer.Error` `Unauthorized`, the message names both accounts, and the wallet is asked to sign nothing.

The account is looked at again right before the prompt: a payment may have waited behind another one, or for its user to change chain.
