---
title: Signing.make
description: An account that signs messages and typed data itself, such as a hardware wallet or a remote signer, as a signer that sends nothing.
---

An account that signs messages and typed data itself, such as a hardware wallet or a remote
signer, as a signer that sends nothing.

## Usage

An account is an address and two functions. Each is given what a person would read on a
device, and gives a signature.

```ts title="device.ts" {13-18,20}
import { Effect } from "effect";
import { type Address, type Hex, Signer, Signing } from "@ethect/core";

/** Your device: it shows what it is asked to sign, and signs when its button is pressed. */
declare const device: {
  readonly address: Address.Address;
  readonly message: (message: Hex.Hex) => Effect.Effect<Hex.Hex, "refused">;
  readonly typedData: (data: Signer.TypedData) => Effect.Effect<Hex.Hex, "refused">;
};

const refused = () => new Signer.Rejected({ message: "The request was refused on the device" });

const account: Signing.Account = {
  address: device.address,
  // the bytes of the message, before the EIP-191 prefix
  signMessage: (message) => Effect.mapError(device.message(message), refused),
  signTypedData: (data) => Effect.mapError(device.typedData(data), refused),
};

export const Device = Signing.make(account);
```

A [`Signer.Account`](/reference/signer/make#account) is a `Signing.Account` with
`signTransaction`: [`Signer.make`](/reference/signer/make) takes it, and sends as well.

## Returns

`Layer<Signer.Signer>`

A layer that provides the [`Signer.Signer`](/reference/signer#the-services) service alone,
with one account. Building it cannot fail.

## Parameters

### account

- **Type:** [`Signing.Account`](#account)

The account that signs.

## Account

- **Type:** `Signing.Account`

| Member | Type | Given |
| --- | --- | --- |
| `address` | `Address.Address` | |
| `signMessage` | `(message: Hex) => Effect<Hex, Signer.Rejected \| Signer.Error>` | the bytes of the message, without the EIP-191 prefix |
| `signTypedData` | `(data: Signer.TypedData) => Effect<Hex, Signer.Rejected \| Signer.Error>` | the typed data |

Each gives a signature as hex: `r ‖ s ‖ v` in 65 bytes, or `r ‖ s` in 64. A class whose
methods use `this` works: they are called on the account.

## Behavior

- **Every signature is checked against the address.** One that does not recover it fails with
  `"InvalidKey"`: a device on the wrong account signs nothing that goes out.
- **A refusal is `Signer.Rejected`.** It is passed on as it is.
- **The account is asked once for each signature.** Nothing is asked again.
- **Nothing is asked of a node.** The program needs no `Transport`.

## Errors

| Error | Reason | When |
| --- | --- | --- |
| `Signer.Rejected` | | the account refused to sign |
| what the account failed with | | any other `Signer.Error` it gives |
| `Signer.Error` | `"InvalidKey"` | the signature is not 64 or 65 bytes, or does not recover the address |
| `Signer.Error` | `"Unauthorized"` | `from` is not the address of the account |
| `Signer.Error` | `"Unknown"` | the typed data cannot be hashed: nothing is asked of the account |

## Under the hood

::Trace

::::Requests
:::Phase{when="`signMessage`"}
::Request{to="program" note="the EIP-191 digest is computed, here"}
::Request{to="other" label="the account" method="signMessage(message)" note="one call, with the bytes of the message"}
::Request{to="program" note="the signature is checked against the digest"}
:::
:::Phase{when="`signTypedData`"}
::Request{to="program" note="the EIP-712 digest is computed, here"}
::Request{to="other" label="the account" method="signTypedData(data)" note="one call"}
::Request{to="program" note="the signature is checked against it"}
:::
::::
