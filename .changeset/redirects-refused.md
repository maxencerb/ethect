---
"@ethect/core": minor
---

**A node that redirects is not followed.** `Transport.http` sent your transaction and your `headers`
to whatever host a node named. Now the call fails, and the message says where to go:
`rpc.example.com redirects to eu.example.com, and is not followed: give the URL it leads to`.

What breaks: a node behind a 307 or a 308. Give the URL it leads to, or follow it as before, with
`FetchHttpClient.layer`:

```ts
Layer.succeed(FetchHttpClient.RequestInit)({ redirect: "follow" });
```

The node of `Blob.beacon` is not followed either: its URL often holds a key.

The gateways of offchain names and lookups were never followed. The failure names the host now, in
place of "it cannot be reached, or it answered with a redirect". They are asked with
`redirect: "manual"`, and no more with `"error"`, which
[Cloudflare Workers refuse](https://github.com/cloudflare/workerd/blob/main/src/workerd/api/http.c%2B%2B)
without the flag `fetch_redirect_error`. No name with a gateway could be read there.
