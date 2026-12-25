---
"@ethect/walletconnect": minor
---

**New: `WalletConnect.connect({ timeout: "1 minute" })`, how long a code is good for.** Five minutes at most, which stays the default. The time is in the code and in the proposal, so a wallet refuses it later, and `approval` fails with `WalletConnect.Error`, reason `NoAnswer`. `WalletConnect.layer` takes it too, for the codes of a wallet picker.

A `timeout` that is no duration above zero, such as `0` or `"120"` from a configuration, makes no code. `connect` fails with the new reason `InvalidOption`.

**Breaking:** a `switch` over every reason of `WalletConnect.Error` needs a case for `InvalidOption`.
