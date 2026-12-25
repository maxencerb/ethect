---
"@ethect/core": minor
---

**A server refuses a sign-in that a stranger could have made, and a person has a set time to sign.**

**What breaks**

| Before | Now |
| --- | --- |
| `Siwe.noncesInMemory({ lifetime: "5 minutes" })` | `Siwe.Nonces.memory({ timeToLive: "5 minutes" })` |
| `Siwe.signedSchema` | `Siwe.Signed`, the type and the schema |
| `Siwe.verify(signed, { domain: "localhost:3000" })` took a message for `http` | `Siwe.verify(signed, { domain: "localhost:3000", scheme: "http" })`. Else it is refused with `Scheme` |
| A message with its address in lowercase was read | `Siwe.Malformed`, field `address`: write `Address.checksum(address)` |
| `Signature.verify` ran the deployment in a signature on an account that was deployed | A deployed account is asked as it is |
| `Signature.verify` failed when an account crashed, and a login route answered 500 | `false`, and `Siwe.Refused` |

- **`Siwe.make`, `Siwe.signIn` and `Siwe.connect`** write the address in the right form. Only a page that writes its text by hand has to change.
- **A deployed account whose owner is a contract not deployed yet** no longer signs in: deploy the owner first. Such a signature costs one `eth_getCode` more. `verifyMessage` and `verifyTypedData` are the same.
- **`field` of `Siwe.Malformed`** can be `"timeout"` too.

**New**

- **[`Siwe.signIn(fields, { timeout: "2 minutes" })`](https://ethect.dev/reference/siwe/sign-in/)** fails with `Signer.Error`, reason `TimedOut`, when nobody signed. A phone over WalletConnect drops the question.

  ```ts
  Siwe.signIn(fields, { timeout: "2 minutes" }).pipe(
    Effect.catchReason("SignerError", "TimedOut", () => Effect.succeed("Nobody signed")),
  );
  ```

**Repaired**

- A stranger could sign in as a deployed account that a call can hand over, such as one owned by whoever holds an NFT. The call was in their signature.
- A nonce that never came was signed as the text `undefined`, and the server refused it. That, or a field of a wrong type, fails before any prompt.
- `Siwe.verify` refused the right person when the `address` it was told to expect was in its checksum form.
- Typed data that contains itself froze the page or the server that hashed it. It is refused at once.
- A page that only connects with `Siwe.connect` ships 3.8 kB less, gzipped.
