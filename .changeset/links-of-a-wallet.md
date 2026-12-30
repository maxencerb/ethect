---
"@ethect/walletconnect": patch
---

The link that a wallet gives to its app is taken only when it opens an app and does nothing else. With a scheme of its own it is `wallet://` and a plain path at most, such as `wallet://main`: one with a query, a fragment or a second address in it is left out. So is one that goes to another machine, such as `ssh://`, or that asks for an install. The page then shows no link, and the request waits in the app.
