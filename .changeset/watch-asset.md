---
"@ethect/core": minor
---

pr: #118

`Connection.watchAsset` asks the connected wallet to show a token in its list (EIP-747). See [its page](https://ethect.dev/reference/connection/watch-asset/).

**Breaking:** Rabby refuses while another of its windows is open, and that is a `SignerError` `"RequestPending"`, no longer a `SignerRejected`.
