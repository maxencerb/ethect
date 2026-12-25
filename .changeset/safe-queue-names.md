---
"@ethect/core": minor
---

**The name of a queue says whose server sees the proposals of a Safe.** `SafeQueue.hosted` is the
service of Safe{Wallet}, and `SafeQueue.at` is one that you run.

```ts
// before
SafeQueue.layer({ apiKey });
SafeQueue.layer({ url: "https://safe.example.com/queue" });

// after
SafeQueue.hosted({ apiKey });
SafeQueue.at("https://safe.example.com/queue", { headers: { authorization } });
```

What breaks:

- **`SafeQueue.layer` and `SafeQueue.Options` are gone.** `SafeQueue.hosted` takes the `apiKey` and the
  `origin`, `SafeQueue.at` takes the URL, then the `headers` and the `origin`.
- The API key goes to `https://api.safe.global` alone. For the staging service of Safe, write
  `SafeQueue.at("https://api.5afe.dev/queue", { headers })`.
