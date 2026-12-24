---
"@ethect/core": patch
---

pr: #151

A connection follows its wallet more closely:

- An account changed while the wallet connects is no longer missed, nor a chain moved by a signature (#134).
- `Connection.reconnect` during a click on Connect no longer leaves the state `reconnecting` for good.
- `Connection.switchChain` adds a chain that Rabby or Rainbow does not know, and hears Rainbow change account (#125).
