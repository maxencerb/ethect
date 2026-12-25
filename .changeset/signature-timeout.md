---
"@ethect/core": minor
---

**A signature takes a `timeout`: how long a person has to sign.**

**New**

- **[`Signer.signMessage(text, { timeout: "2 minutes" })`](https://ethect.dev/reference/signer/sign-message/#a-time-limit)** and **[`Signer.signTypedData(data, { timeout })`](https://ethect.dev/reference/signer/sign-typed-data/#optionstimeout-optional)** fail with `Signer.Error`, reason `TimedOut`, when nobody signed. A phone over WalletConnect drops the question. There is no limit by default.

  ```ts
  yield* Signer.signMessage("I agree to the terms", { timeout: "2 minutes" });
  ```
