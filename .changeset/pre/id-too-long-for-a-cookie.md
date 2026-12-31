---
"@ethect/core": patch
---

**A wallet with a very long id does not leave the one before it in the cookie.** A browser drops a cookie of more than 4,096 bytes and keeps the last one, so the page went back to a wallet the user had left. `Connection.toCookie` now writes that no wallet is connected when the id alone does not fit, and `Wallets.browser` leaves out a wallet whose id is longer than 253 characters, the longest name a site can have.
