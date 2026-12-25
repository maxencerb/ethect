---
"@ethect/walletconnect": patch
---

Tabs that share one socket keep hearing when one of them is stopped by the browser.

- A tab that is frozen, or kept whole for when somebody goes back to it, closes its socket and gives its place to another tab right then. The others were deaf for up to 23 seconds before. When it is back it asks again for all it listens to.
- A tab that wakes no longer does what it was asked while it was stopped. It could send a request to pay that another tab had been told was never sent.
- "Nothing was sent" is only said with a proof. A request to pay that the relay had could be said to be unsent when the page was left right after, when the tab with the socket was closed or ran an older version of the page, or when a question crossed its answer. An app that asks again then has two payments. It is asked for again now, the same message, and fails with `Unconfirmed` once its time is over.
- A message goes from tab to tab with its end: none sends it after that.
- A request that was cancelled while the relay was away went out once it was back, from the tab that has the socket. That tab is told now, and does not send it.
- A page that may not use locks, or open a channel, as inside a sandboxed frame, connects by itself. Each call waited there for ever, or stopped the program.
