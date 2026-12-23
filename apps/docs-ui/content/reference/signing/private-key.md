---
title: Signing.privateKey
description: A local key that signs messages and typed data, and sends nothing. The key is always a Redacted, and is never written anywhere.
---

A local key that signs messages and typed data, and sends nothing. The key is always a
`Redacted`, and is never written anywhere.

## Usage

```ts title="sign.ts" {7,10-11}
import { Config, Effect, Layer } from "effect";
import { Signer, Signing } from "@ethect/core";

declare const permit: Signer.TypedData;

// The key is read from the environment as a secret, and given as it is.
const Key = Layer.unwrap(Effect.map(Config.Redacted("PRIVATE_KEY"), Signing.privateKey));

const program = Effect.gen(function* () {
  const message = yield* Signer.signMessage("hello"); // under EIP-191
  const typed = yield* Signer.signTypedData(permit); // under EIP-712
  return { message, typed };
});

const signed = await program.pipe(Effect.provide(Key), Effect.runPromise);
```

The program needs no node: it has no [`Transport`](/reference/transport). It signs as
[`Signer.privateKey`](/reference/signer/private-key) does, and the same key gives the same
signatures.

### A plain string does not compile

A key that is a `string` can be logged, serialised, or end up in an error. A
[`Redacted`](https://effect.website/docs/data-types/redacted/) cannot.

```ts {3-4}
import { Signing } from "@ethect/core";

// @ts-expect-error a private key is never a plain string
Signing.privateKey(process.env["PRIVATE_KEY"] ?? "");
```

### A key that sends as well

A program that signs and sends builds its signer with
[`Signer.privateKey`](/reference/signer/private-key): one layer provides both services. Two
layers over the same key are not needed.

## Returns

`Layer<Signer.Signer, Signer.Error>`

A layer that provides the [`Signer.Signer`](/reference/signer#the-services) service alone,
with one account: the address of the key. Building it fails with `SignerError`
`"InvalidKey"` when the value is no key.

## Parameters

### key

- **Type:** `Redacted<string>`

The private key: 32 bytes of hex, with the `0x` prefix or without it, in either case. It has
to be above zero and below the order of secp256k1.

## Behavior

- **The key stays in its wrapper.** It is read for the time of one signature, and its bytes
  are wiped after. Nothing holds it unwrapped: not the layer, not the service.
- **The key is never written.** No failure, message, log or span holds it. Printing the layer
  shows no key. What is not a key fails with a message that quotes nothing.
- **It is checked when the layer is built.** A value that is no key fails the layer, before
  anything is signed.
- **A signature is not recovered.** The key its address was derived from makes it: checking it
  again would only cost time.
- **It holds one account.** A `from` that is not the address of the key fails with
  `"Unauthorized"`.
- **Nothing is asked of a node.** Typed data is hashed here, whatever chain its domain names.

## Errors

| Error | Reason | When |
| --- | --- | --- |
| `Signer.Error` | `"InvalidKey"` | the value is no key: the layer is not built |
| `Signer.Error` | `"Unauthorized"` | `from` is not the address of the key |
| `Signer.Error` | `"Unknown"` | the typed data cannot be hashed: `message` says which type or field |

## Under the hood

::Trace

::::Requests
:::Phase{when="building the layer"}
::Request{to="program" note="the address is derived from the key. No request"}
:::
:::Phase{when="`signMessage`, `signTypedData`"}
::Request{to="program" note="the digest is signed, here. No request"}
:::
::::
