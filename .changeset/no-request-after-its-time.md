---
"@ethect/walletconnect": patch
---

**A tab that wakes sends no request whose time is over.** A browser may stop a tab that waits for the relay. When it woke, the tab sent its request again, however late.

It could also say "Nothing was sent" of a payment it had just asked for again. It now waits to hear what became of it.

`Relay.Outgoing` has an optional `until`, the time after which a message is of no use. A relay of your own should not send it after that.
