---
"@ethect/core": patch
---

How long a socket was connected no longer depends on the date of the machine. When the date was set back while it was connected, a connection that had worked for hours was taken for one that closed at once: calls failed for a moment, with a warning, where the next connection is made at once.
