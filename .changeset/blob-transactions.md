---
"@ethect/core": minor
---

pr: #133

A private key can post data to Ethereum in blobs (EIP-4844), as rollups do, and `Blob` reads it back from a beacon node.

```ts
const sidecar = yield* Blob.sidecar(Blob.fromBytes(data));
const receipt = yield* Tx.send({ to: inbox }, { fields: { sidecar } });
```

You install the KZG library, `c-kzg` or `micro-eth-signer`: see [Send blobs](https://ethect.dev/guides/blobs/).

**Breaking: `fields` that are of one transaction are refused when they are given once for several.** A `nonce` given once for two calls signed both at that nonce. A list of `fields` has one set for each call, `{}` for a call with nothing to set. Anything else fails with `Tx.Unsupported` `"signing"`, before anything goes out.

```ts
// before
Tx.send([approve, deposit], { fields: { nonce } });
// after
Tx.send([approve, deposit], { fields: [{ nonce }, { nonce: nonce + 1 }] });
```

**Breaking for `TestSigner` with `atomic: "supported"`:** a list of `fields` for calls that run as one is refused with `"atomic"`. It took the first set and dropped the others.
