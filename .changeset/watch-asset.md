---
"@ethect/core": minor
---

pr: #118

`Connection.watchAsset` asks the connected wallet to show a token in its list (EIP-747). See [its page](https://ethect.dev/reference/connection/watch-asset/).

**Breaking:** two refusals of Rabby are a `SignerError`, no longer a `SignerRejected`: `"RequestPending"` while another of its windows is open, and `"Unauthorized"` when it holds no account.
