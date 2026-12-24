---
"@ethect/core": patch
---

**`Connection.switchChain` offers its chain to Rainbow.** Rainbow answers a switch to a chain it does not know with "invalid request" (`-32600`), and no `4902`: it was read as an unknown failure, and the chain was never offered to it. It is read as `"UnknownChain"` now, before a signature too. A user who refuses to add the chain is `SignerRejected` there as well: Rainbow says so with `-32003`.

When a wallet still does not know the chain after it was offered, the message of the failure ends with the wallet's own words: it may have refused for another reason.

`TestWallet.profiles.rainbow` answers both that way, as read in `@rainbow-me/provider` 0.2.0.
