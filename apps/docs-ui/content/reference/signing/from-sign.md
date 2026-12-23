---
title: Signing.fromSign
description: Anything that signs a digest, such as a KMS or an HSM, as a signer of messages and typed data that sends nothing. The key never enters the program.
---

Anything that signs a digest, such as a KMS or an HSM, as a signer of messages and typed data
that sends nothing. The key never enters the program.

## Usage

A KMS holds the key and signs 32 bytes with it. The signer hashes the message or the typed
data, and asks for one signature.

```ts title="orders.ts" {17-28,33}
import { Config, Effect, Layer } from "effect";
import { Address, Hex, Signer, Signing } from "@ethect/core";

/** Your KMS client: it signs a digest with the key it holds, and gives `r` and `s`. */
declare const kms: {
  sign(request: {
    readonly keyId: string;
    readonly digest: Uint8Array;
  }): Promise<{ readonly r: Uint8Array; readonly s: Uint8Array }>;
};
declare const order: Signer.TypedData;

export const Desk = Layer.unwrap(
  Effect.gen(function* () {
    const keyId = yield* Config.String("KMS_KEY_ID");
    const address = yield* Address.make(yield* Config.String("DESK_ADDRESS"));
    const sign = (digest: Hex.Hex) =>
      Effect.gen(function* () {
        const bytes = yield* Hex.toBytes(digest);
        const { r, s } = yield* Effect.tryPromise(() => kms.sign({ keyId, digest: bytes }));
        // 64 bytes, r then s: the signer finds which of the two points signed
        return Hex.concat(Hex.fromBytes(r), Hex.fromBytes(s));
      }).pipe(
        Effect.mapError(
          () => new Signer.Error({ reason: "Disconnected", message: "The KMS did not sign" }),
        ),
      );
    return Signing.fromSign({ address, sign });
  }),
);

// An order signed off-chain: one call to the KMS, and no node.
const signature = Signer.signTypedData(order).pipe(Effect.provide(Desk));
```

To send with the same KMS, build the signer with
[`Signer.fromSign`](/reference/signer/from-sign): it takes the same `signer`, and provides
both services.

## Returns

`Layer<Signer.Signer>`

A layer that provides the [`Signer.Signer`](/reference/signer#the-services) service alone,
with one account: `address`. Building it cannot fail: nothing is asked of what signs until
something is signed.

## Parameters

### signer.address

- **Type:** [`Address.Address`](/reference/primitives/address)

The address of the key that signs. A signature that does not recover it is refused.

### signer.sign

- **Type:** `(digest: Hex) => Effect<Hex, Signer.Error>`

Signs 32 bytes, and gives the signature as hex:

| The signature | Bytes | Read as |
| --- | --- | --- |
| `r ‖ s ‖ v` | 65 | `v` is 0, 1, 27 or 28 |
| `r ‖ s` | 64 | the parity is the one that recovers `address` |

## Behavior

- **What signs sees a digest, and nothing else.** Not the message, not the typed data.
- **Two digests.** A message: its EIP-191 digest. Typed data: its EIP-712 digest.
- **Every signature is checked against the address.** One made by another key, or for another
  digest, fails with `"InvalidKey"`.
- **A signature is made canonical.** An `s` in the upper half of the curve's order is put in
  the lower half, with its parity.
- **A 64-byte signature is `r ‖ s`.** It is not read as the compact form of EIP-2098.
- **Nothing is asked of a node.** The program needs no `Transport`.

## Errors

| Error | Reason | When |
| --- | --- | --- |
| what `sign` failed with | | the KMS could not sign |
| `Signer.Error` | `"InvalidKey"` | the signature is not 64 or 65 bytes, or does not recover `address` |
| `Signer.Error` | `"Unauthorized"` | `from` is not `address` |
| `Signer.Error` | `"Unknown"` | the typed data cannot be hashed: nothing is asked of the KMS |

## Under the hood

::Trace

::::Requests
:::Phase{when="`signMessage`, `signTypedData`"}
::Request{to="program" note="the digest is hashed, here"}
::Request{to="other" label="what holds the key" method="sign(digest)" note="one call. No node is asked"}
::Request{to="program" note="the signature is checked against `address`"}
:::
::::
