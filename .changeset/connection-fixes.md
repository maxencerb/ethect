---
"@ethect/core": patch
---

pr: #151

A connection follows its wallet more closely:

- An account changed while the wallet connects is no longer missed, nor a chain moved by a signature (#134).
- `Connection.reconnect` during a click on Connect no longer leaves the state `reconnecting` for good.
- A signature that nobody answers holds the next one back for a minute, and no longer for good (#155).
- `Connection.switchChain` adds a chain that Rabby or Rainbow does not know, and a connection hears Rainbow change account (#125).
