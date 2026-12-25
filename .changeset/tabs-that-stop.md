---
"@ethect/walletconnect": patch
---

Tabs that share one socket keep hearing when one of them is stopped by the browser.

- A tab that is frozen, or kept whole for when somebody goes back to it, closes its socket and gives its place to another tab right then. The others were deaf for up to 23 seconds before. When it is back it asks again for all it listens to.
- A tab that wakes no longer does what it was asked while it was stopped. It could send a request to pay that another tab had been told was never sent.
- A message sent by a tab that died in the same instant is not said to be unsent by the next one.
- A page that may not use locks, or open a channel, as inside a sandboxed frame, connects by itself. Each call waited there for ever, or stopped the program.
