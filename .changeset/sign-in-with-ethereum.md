---
"@ethect/core": minor
---

**Sign in with Ethereum: `Siwe`, a new entry point, for the browser and for the server.** The browser signs a message that names the site and holds a nonce. The server checks the text, the domain, the times and the signature, and takes the nonce, which works once. Each side ships nothing of the other.

```ts
import { Siwe } from "@ethect/core/siwe";

// on the server, before the user signs
const nonce = yield* Siwe.nonce;

// in the browser: the connected wallet signs
const signed = yield* Siwe.signIn({ domain: location.host, uri: location.origin, chainId: 1, nonce });

// on the server: who signed in
const { address } = yield* Siwe.verify(signed, { domain: "app.example.com" });
```

- `Siwe.connect(wallet, fields)` connects a wallet and signs in: one prompt on a wallet with ERC-7846, two on any other. Given up at either prompt, the wallet takes it away. For this the service `Connection.Connection` has one more member, `prompt`: a layer of your own that provides it needs `prompt: (_, asks) => asks` at least.
- `Siwe.make` and `Siwe.parse` write and read the message of EIP-4361, strictly by its grammar. What they refuse is a `SiweMalformed` with the field that is wrong.
- `Siwe.verify` fails with a `SiweRefused` whose `reason` is the rule: `"Domain"`, `"Statement"`, `"Expired"`, `"Signature"`, `"Nonce"` and the others. Accounts that are contracts are asked on the node, deployed (ERC-1271) or not yet (ERC-6492).
- `Siwe.Nonces` keeps the nonces: `Siwe.noncesInMemory()` for one server, or a layer of your own for several.
- `Siwe.Failure` is everything `Siwe.signIn` and `Siwe.connect` can fail with.
- `TestWallet.make({ accounts, signIn: true })` is a wallet that connects and signs in with one prompt.
- `Recap` writes and reads ReCaps, ERC-5573: what a sign-in grants, as data and as the sentences the user reads.

**Breaking, for code that reads the capabilities `Wallet.connect` answers** (`@ethect/core/rpc`): each one is `unknown`, where it was `Record<string, unknown>`. A wallet can answer anything there: check it before you read inside.

```ts
// before
capabilities?.["signInWithEthereum"]?.["signature"]; // unknown

// after
const answer = capabilities?.["signInWithEthereum"]; // unknown
if (Predicate.hasProperty(answer, "signature")) answer.signature; // unknown
```
