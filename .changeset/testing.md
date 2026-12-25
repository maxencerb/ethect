---
"@ethect/core": minor
---

**A test of a send needs no node, and one that wants a node gets it at once.**

**What breaks**

| Before | Now |
| --- | --- |
| `AnvilNode.AnvilError` | `AnvilNode.Error`. The tag is still `"AnvilError"` |
| A `TestSafe` executed or replaced a payment, and `Replaced` came at once | Mine 10 blocks after `page.reject` |
| `TestCoinbase` closed its popup in the turn of its answer | It closes 200 ms later. A test that counts popups runs `coinbase.close` first |
| `TestPasskey` took any `rpId` | It refuses one that is not the domain of the page. Give the page with `origin` |
| A `TestWallet` over a `MockProvider` took a batch for two transactions | It says that a batch needs anvil |

**New**

- **[`MockProvider.node()`](https://ethect.dev/reference/testing/mock-provider/)** takes a transaction with no node: it keeps balances, nonces and blocks, and refuses what a node refuses. **`MockProvider.read`** answers a function of a contract.

  ```ts
  const provider = MockProvider.make([
    MockProvider.read(Erc20.balanceOf, () => Effect.succeed(7n)),
    ...MockProvider.node(),
  ]);
  ```

- **[`AnvilNode.layer({ reuse: true })`](https://ethect.dev/reference/testing/anvil-node/)** gives each test a node as new, without starting one.
- **[`AnvilNode.http()` and `AnvilNode.webSocket()`](https://ethect.dev/reference/testing/anvil-node/)** are the transports of the node of a test.
- **[`AnvilNode.placeSafe(read)`](https://ethect.dev/reference/testing/place-safe/)** puts Safe's contracts on a fresh anvil, from the package Safe publishes.
- **[`TestPaymaster`](https://ethect.dev/reference/testing/test-paymaster/)** pays for the operations of a test, and `approve` says which it refuses.
- **[`TestSigner`](https://ethect.dev/reference/testing/test-signer/) keeps a `limit`** as a signer with a key does.
- **[`TestSigner.keys`](https://ethect.dev/reference/testing/test-signer/)** are the private keys of `TestSigner.accounts`: `Signer.privateKey(TestSigner.keys[0])`.
- **[`page.goTo` and `page.lag`](https://ethect.dev/reference/testing/test-safe/)** of `TestSafe` have the user go to another Safe, and Safe's service be late.

**Repaired**

- A `TestWallet` like Rainbow refused an open payment once it was moved to another chain. It sends it there, as Rainbow does, so a test sees the loss.
- The package is tested on anvil 1.11. There, and on geth, `limit` of `Debug.traceTransaction` is a size in bytes, as its page now says.
