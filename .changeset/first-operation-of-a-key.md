---
"@ethect/core": patch
---

**The first operation of a key's account goes alone again.** [`SmartAccount.simple7702`](https://ethect.dev/reference/erc4337/smart-account/simple7702/) and `SmartAccount.eip7702` upgrade the account of a key in its first operation. Since 0.1.0-alpha.9, two sends at once both carried the upgrade. A bundler holds one at a time: Alto refuses the second, or drops the first for one that pays 10% more. An account that a factory deploys was not concerned.

- **The second send waits for the first**, before anybody is asked to sign it.
- **When you interrupt the first send, the next one takes its nonce**, so that one of the two runs. Both could run.
- **When nobody can say whether the bundler has the first one**, the next send gives it the same bytes again, and goes after it.
- **A first one that is lost holds nobody.** The next send goes, and both can run, each once.
