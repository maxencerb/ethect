---
title: Errors across a boundary
description: A failure that crosses from a server to a browser, or into a message log, keeps its tag and its fields. Declare the Schemas of the errors as the error of a query or a command, match them on the other side, and keep the secrets out.
---

Every failure of ethect is a class with a Schema: [`Err.schema(C)`](/reference/err/schema)
gives it. Declared as the `error` of a query, a command or an RPC, a failure is written as its
tag and its fields, and read back on the other side as an instance of its class. There,
`Effect.catchTag`, `Effect.catchReason` and `Match` work as they do where it failed.

:::Files
```ts title="vault.ts" {11,17,21}
import { Schema } from "effect";
import { Abi, AbiError, Call, Contract, Erc4626, Err, Signer, Transport, Tx } from "@ethect/core";

export class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}
export class EnforcedPause extends Err.make("EnforcedPause", {}) {}

// ERC-4626, with the two errors this vault reverts with.
export const Vault = Contract.extend(Erc4626, Contract.make({ ExceededMaxDeposit, EnforcedPause }));
// A custom error is no Schema: `Err.schema` gives its own, when a program asks for it.
export const VaultErrors = [ExceededMaxDeposit, EnforcedPause].map(Err.schema);

// What a read of the vault fails with: one of its errors, a plain revert, an `AbiError`, or a
// failure of the node.
export const ReadFailure = Schema.Union([...VaultErrors, Call.Error]);

// What a deposit fails with, `Tx.Failure`. The reason of a revert is read with the errors listed.
export const DepositFailure = Schema.Union([
  Tx.Reverted.schema(VaultErrors),
  Err.schema(Tx.Dropped),
  Err.schema(Tx.Unsupported),
  Err.schema(Tx.Partial),
  Err.schema(Signer.Rejected),
  Err.schema(Signer.Error),
  Err.schema(AbiError.AbiError),
  Transport.Error,
]);
```
```ts title="server.ts" {6,11-13}
import { Effect, Schema } from "effect";
import { Call, type Address } from "@ethect/core";
import { ReadFailure, Vault } from "./vault";

// The JSON form: each `bigint` is a decimal string, each address is in EIP-55.
const Failure = Schema.toCodecJson(ReadFailure);

// The body of a response: the amount, or the failure as JSON data.
export const maxDeposit = (vault: Address.Address, receiver: Address.Address) =>
  Call.read({ to: vault, data: Vault.maxDeposit(receiver) }).pipe(
    Effect.map((max) => ({ ok: true as const, max: max.toString() })),
    Effect.catch((failure) =>
      Effect.map(Schema.encodeEffect(Failure)(failure), (error) => ({ ok: false as const, error })),
    ),
  );
```
```ts title="browser.ts" {8,11,13,15}
import { Effect, Schema } from "effect";
import { ReadFailure } from "./vault";

const Failure = Schema.toCodecJson(ReadFailure);

// What the server sent as `error`, read back as the class it was on the server.
export const shown = (error: unknown) =>
  Schema.decodeUnknownEffect(Failure)(error).pipe(
    Effect.flatMap((failure) => Effect.fail(failure)),
    // by its tag
    Effect.catchTag("EnforcedPause", () => Effect.succeed("The vault is paused")),
    // by the reason of a failure that has several
    Effect.catchReason("RpcError", "LimitExceeded", () => Effect.succeed("The node is busy")),
    // every failure has a message, and data that is no failure is a `SchemaError`
    Effect.catch((failure) => Effect.succeed(failure.message)),
  );
```
:::

The two sides share `vault.ts`: the classes, and the Schemas made of them. Nothing else is
needed: the tag says which class a failure is, and its Schema reads its fields.

- **Declare a union.** A program fails with several errors, and `Schema.Union` of their Schemas
  reads whichever was written. `Call.Error` and `Transport.Error` are such unions already.
- **A program that writes no failure ships no Schema.** The classes are plain `Data` classes,
  and `Err.schema` builds the Schema of one the first time it is asked for.
- **Write JSON through `Schema.toCodecJson`.** Effect's RPC and HTTP API do. Plain
  `Schema.encode` keeps each `bigint`, which `JSON.stringify` refuses.
- **Reading checks.** Data that is no failure of the union, or a field out of the range of its
  type, fails with a `SchemaError`. `new` checks nothing, on either side.

## With effect/ui

A query and a command of `effect/ui` take a Schema as their `error`: the Schemas the fence
below takes are those of `vault.ts`. `effect/ui` is in `effect` since 4.2. Effect marks it
experimental: it can change in a patch release.

```ts {10,21,32-35}
import { Effect, Schema } from "effect";
import { Command, Query, UiSchema } from "effect/ui";
import { Address, Call, Signer, Transport, Tx } from "@ethect/core";
import { Receipt } from "@ethect/core/rpc";
import { DepositFailure, ReadFailure, Vault } from "./vault";

class MaxDeposit extends Query.Service<MaxDeposit>()("vault/MaxDeposit", {
  args: { vault: Address.schema, receiver: Address.schema },
  success: Schema.BigInt,
  error: ReadFailure, // rendered on the server, read in the browser
  staleTime: "12 seconds",
}) {
  static readonly layer = this.toLayer(({ vault, receiver }) =>
    Call.read({ to: vault, data: Vault.maxDeposit(receiver) }),
  );
}

class Deposit extends Command.Service<Deposit>()("vault/Deposit", {
  args: { vault: Address.schema, assets: Schema.BigInt, receiver: Address.schema },
  success: Receipt.schema,
  error: DepositFailure, // signed in the browser: the Schema types the failure, and prints it
}) {
  static readonly layer = this.toLayer(Effect.gen(function* () {
    const context = yield* Effect.context<Signer.Sender | Transport.Transport>();
    return ({ vault, assets, receiver }) =>
      Tx.send({ to: vault, data: Vault.deposit(assets, receiver) }).pipe(Effect.provide(context));
  }));
}

const Message = UiSchema.TaggedEnum({ Deposited: {}, DepositFailed: { text: Schema.String } });
const deposit = (vault: Address.Address, assets: bigint, receiver: Address.Address) =>
  Deposit.make({ vault, assets, receiver }).pipe(Command.match({
    onSuccess: () => Message.Deposited(),
    onFailure: (failure) => Message.DepositFailed({ text: failure.message }),
  }));
```

- **A query** is fetched where the page is rendered. Its failure is written into the page with
  the rest of its state, and read in the browser as the class it was on the server.
- **A command** signed in the browser sends nothing over a wire. Its `error` is still a Schema:
  it types the failure, and a `Story` prints the failure through it.

## Match by tag and by reason

Read back, a failure is matched as it would be where it failed. `Match.valueTags` takes every
tag of a union, so a tag left out does not compile. A revert is matched by the tag of its
reason.

```ts title="text.ts" {5-7}
import { Match } from "effect";
import type { DepositFailure } from "./vault";

export const depositText = (failure: (typeof DepositFailure)["Type"]): string =>
  Match.valueTags(failure, {
    TxReverted: ({ reason }) =>
      Match.valueTags(reason, {
        ERC4626ExceededMaxDeposit: ({ max }) => `At most ${max} can be deposited now`,
        EnforcedPause: () => "The vault is paused",
        RevertReason: ({ message }) => message,
        RevertPanic: ({ code }) => `The vault failed (panic ${code})`,
        // an error that `Tx.Reverted.schema` did not list crosses as this, with its data
        RevertUnknown: ({ selector }) => `The vault reverted with ${selector}`,
      }),
    TxDropped: ({ replacedBy }) => (replacedBy ? "Replaced in your wallet" : "Dropped by the network"),
    TxUnsupported: ({ message }) => message,
    TxPartial: ({ failedAt }) => `Only the calls before ${failedAt} were sent`,
    SignerRejected: () => "You declined in your wallet",
    SignerError: ({ reason, cause }) =>
      reason === "ChainMismatch"
        ? "Switch chain in your wallet"
        : cause?._tag === "RpcError" // the wallet's answer crosses whole
          ? `Your wallet said: ${cause.reason._tag}`
          : "Your wallet could not do it",
    AbiError: ({ message }) => message,
    RpcError: ({ reason }) => `The node refused: ${reason._tag}`,
    TransportError: ({ reason }) => (reason._tag === "Unreachable" ? "No node answered" : "The node failed"),
  });
```

| Function | Matches |
| --- | --- |
| `Effect.catchTag("EnforcedPause", handler)` | one failure, by its tag |
| `Effect.catchReason("TxReverted", "EnforcedPause", handler)` | one `reason` of a failure that has several: a revert, an `RpcError`, a `TransportError` |
| `Match.valueTags(failure, { … })` | every tag, one handler each. A tag left out does not compile |
| `failure instanceof EnforcedPause` | the class. It holds on the other side too |

## The revert of a send

A custom error is known by its class, so the Schema of a revert lists the Schemas its reason
may be: [`Tx.Reverted.schema(errors)`](/reference/tx/failures#txrevertedschema). For the calls
a function builds, [`Err.of(calls)`](/reference/err/of#the-schema-of-a-revert) gives the
classes, and `Err.schema` the Schema of each.

```ts {10,14}
import { Schema } from "effect";
import { Err, Tx, type Address } from "@ethect/core";
import { EnforcedPause, Vault } from "./vault";

declare const vault: Address.Address;
declare const me: Address.Address;
const calls = [{ to: vault, data: Vault.deposit(100n, me) }];

// Tx.RevertedSchema<ExceededMaxDeposit | EnforcedPause>: the errors the calls declare
const Reverted = Schema.toCodecJson(Tx.Reverted.schema(Err.of(calls).map(Err.schema)));

const written = Schema.encodeSync(Reverted)(new Tx.Reverted({ reason: new EnforcedPause({}), receipts: [] }));
// { _tag: "TxReverted", reason: { _tag: "EnforcedPause" }, receipts: [] }
Schema.decodeUnknownSync(Reverted)(written).reason instanceof EnforcedPause; // true
```

| The reason | Read back as |
| --- | --- |
| an error the list names | an instance of its class, its fields read by their [Solidity types](/reference/err/schema#how-a-field-is-written) |
| `RevertReason`, `RevertPanic`, `RevertUnknown` | the same |
| a custom error the list does not name | a `RevertUnknown`, with the revert data it was read from: [`Err.decode`](/reference/err/decode) reads it as the error later |

`Err.schema(Tx.Reverted)` lists no error: every custom error crosses as a
`RevertUnknown`.

## What each cause becomes

A failure that holds another crosses with what can be written of it.

| Field | Where it was made | After a trip |
| --- | --- | --- |
| `TransportError.cause` | the HTTP client's or the socket's own error, which holds the URL | absent: it is never written |
| `SignerError.cause` | an `RpcError` or a `CodecError` | the same class, with its fields |
| `TxReverted.cause` | an `RpcError` | the same class |
| `CodecError.cause` | the `SchemaError` of an answer that does not decode | an `Error` with the same name and message, and no `issue` |
| `CodecError.value` | what the node or the wallet sent | the JSON written: a `bigint` as hex, an `Error` as `{ name, message }` |
| `RpcError.data` | what the node sent | the same JSON |
| `message` | made from the fields, or given | the same text: a message made from the fields is made again |

What cannot be written as it is, is left out or written as JSON, and the failure still
crosses with its tag. A failure fails to write only when a field is not of its type, such as a
value out of range given to `new`. Data that is no failure of the union fails to read.

## Keep the secrets out

A failure that crosses is written in clear: into a page, a message log, a log of your server.
What it holds, and what it never does:

```ts title="node.ts" {8-10}
import { Config, Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Transport } from "@ethect/core";
import { mainnet } from "@ethect/core/chains";

// A URL with a key in it is a `Redacted`: no failure writes it, in its message or anywhere else.
export const Node = Layer.unwrap(
  Effect.map(Config.Redacted("RPC_URL"), (url) =>
    Transport.layer(mainnet.pipe(Transport.http(url))),
  ),
).pipe(Layer.provide(FetchHttpClient.layer));
```

- **Read the URL with `Config.Redacted`.** A failure of a `Redacted` URL names it
  `<redacted>`: its message, the body of an `HttpStatus`, nothing holds it. A plain string URL
  is written in the message as it is.
- **The `cause` of a `TransportError` is never written.** It is the HTTP client's own error,
  which holds the URL.
- **What a node sent is passed on.** The `data` of an `RpcError` and the `value` of a
  `CodecError` are what the node answered, as JSON. A node that echoes a secret in its answer
  puts it there: point a server at a node you trust.
- **A private key is never in a failure.** [`Signer.privateKey`](/reference/signer/private-key)
  takes a `Redacted` alone, and no failure holds it.

:::Caution{title="Tags are data once they cross"}
A page, a persisted query or a message log holds the tags it was written with, and reads them
back by tag. The tags of ethect are part of its API: they are renamed only in a release that
says so.
:::

## Under the hood

::Trace

The Schema writes the tag and the fields. The other side reads the tag first: it says which
class reads the rest.

::::Requests
:::Phase{when="on the server: `Call.read({ to: vault, data: Vault.maxDeposit(receiver) })`"}
::Request{to="node" method="eth_call" note="the call reverts with the data of `EnforcedPause()`"}
::Request{to="program" label="server" note="the read fails with an `EnforcedPause`, the class of `vault.ts`"}
::Request{to="program" label="server" note="`Schema.toCodecJson(ReadFailure)` writes it: `{ &quot;_tag&quot;: &quot;EnforcedPause&quot; }`"}
:::
:::Phase{when="in the browser: `Schema.decodeUnknownEffect(Failure)(error)`"}
::Request{to="program" label="browser" note="the tag picks the class of the union, and the class checks the fields"}
::Request{to="program" label="browser" gives="an `EnforcedPause`, with its message" note="`instanceof`, `catchTag` and `Match` see the class of the server"}
:::
::::

- [Errors](/guides/errors#every-failure) lists every failure, and which have a Schema.
- [`Err.schema`](/reference/err/schema#how-a-field-is-written) says how each Solidity type is written.
- [`Tx.pendingSchema`](/reference/tx/wait#txpendingschema) is the Schema of what was sent, for
  the arguments of a command or a message.
