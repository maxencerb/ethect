---
"@ethect/walletconnect": minor
---

**New: `WalletConnect.connect({ timeout: "1 minute" })`, how long a code is good for.** Five minutes at most, which stays the default. The time is in the code and in the proposal, so a wallet refuses it later, and `approval` fails with `WalletConnect.Error`, reason `NoAnswer`. `WalletConnect.layer` takes it too, for the codes of a wallet picker.
