---
"@ethect/walletconnect": patch
---

**A wallet does not ask its user about an old request again.** A request that names no time counts from its id, also when the id is a text, and so does the week that is the longest any request is good for. Both counted from the moment it came, so that one a relay gave again after a week could be shown as a new one.
