---
"@ethect/core": patch
---

An `AnvilNode.Error` does not repeat the fork URL, the `--fork-header` nor the `--mnemonic` that anvil was started with: `<redacted:--fork-url>` stands there. When no shell can be started, the reason is in the `message`, and there is no `cause`. See [`AnvilNode`](https://ethect.dev/reference/testing/anvil-node/#anvilnodeerror).
