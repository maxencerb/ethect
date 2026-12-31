---
"@ethect/core": minor
---

**Breaking:** the cookie of the connection is `Secure` on a page of `https:`. `Connection.page`, `Connection.remembered` and `Connection.toCookie` write it so by default. It is sent and written over HTTPS alone.

```ts
// before, on https://app.example.com
Connection.toCookie(state); // "connection=…; SameSite=Lax"
// after
Connection.toCookie(state); // "connection=…; SameSite=Lax; Secure"
```

- A site that is served on `http:` too gives `secure: false`, or its pages there do not see the cookie:

  ```ts
  Connection.page({ wallets: Wallets.browser, remember: { secure: false } });
  ```

- A server that writes the cookie has no page to look at. It gives `secure: true`, as before.
