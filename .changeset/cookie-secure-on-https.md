---
"@ethect/core": minor
---

**The cookie of the connection is `Secure` on a page of `https:`.** `Connection.page`, `Connection.remembered` and `Connection.toCookie` write it so by default. It is sent and written over HTTPS alone.

- A site that is served on `http:` too gives `secure: false`, or its pages there do not see the cookie.
- A server that writes the cookie has no page to look at. It gives `secure: true`, as before.
