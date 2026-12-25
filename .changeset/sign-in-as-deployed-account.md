---
"@ethect/core": minor
---

**Nobody signs in as a deployed contract account with a call of their own.** A signature can say how to deploy its account (ERC-6492), and the standard also runs that call on an account that is there already, before it asks it. An account that a stranger can change, such as one that belongs to whoever holds an NFT, could be made the sender's for the length of the check. `Siwe.verify` now asks a deployed account as it is on the chain. Such a signature costs one `eth_getCode` more.

**Breaking:** a deployed account whose owner is a contract that is not deployed yet is refused with `Signature`. Its signature said how to deploy that owner, and it signed in before. Deploy the owner first.

An account that is not deployed yet still signs in, with the call that its sender chose. If anyone can create it and take it, a stranger can sign in to it: [`Siwe.verify`](https://ethect.dev/reference/siwe/verify/#expected) says how to refuse such accounts.
