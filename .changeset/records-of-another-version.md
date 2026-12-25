---
"@ethect/walletconnect": patch
---

**Two versions of an app in two tabs no longer undo each other.** After you publish a new version, a user may have the old one open in another tab. A session, a code or a request that one version cannot read was removed from the store. It is now left as it is, and the log says so at debug level.

In a wallet, a request that the newer version had written down was asked of the user a second time. It is not any more.
