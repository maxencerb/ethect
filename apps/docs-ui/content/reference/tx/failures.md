---
title: Failures
description: What sending fails with. Each failure is a value with a tag and a message, and says what was sent before it.
---

What sending fails with. Each failure is a value with a tag and a message, and says what was
sent before it.

```ts {7-12}
import { Effect } from "effect";
import { type Call, Tx } from "@ethect/core";

const outcome = (calls: ReadonlyArray<Call.Call<unknown, unknown>>) =>
  Tx.send(calls).pipe(
    Effect.map((receipts) => `Mined: ${receipts.length} receipts`),
    Effect.catchTags({
      SignerRejected: () => Effect.succeed("You refused to sign"),
      TxReverted: (error) => Effect.succeed(`Reverted, after ${error.receipts.length} receipts`),
      TxDropped: (error) => Effect.succeed(`Replaced by ${error.replacedBy ?? "nothing known"}`),
      TxPartial: (error) => Effect.succeed(`Stopped at call ${error.failedAt}`),
    }),
    // every failure has a message
    Effect.catch((error) => Effect.succeed(error.message)),
  );
```

| Failure | `_tag` | From | What was sent |
| --- | --- | --- | --- |
| [`Tx.Reverted`](#txreverted) | `"TxReverted"` | `submit`, `wait`, `receipt`, `send`, `simulate` | nothing, or what its `receipts` show |
| [`Tx.Dropped`](#txdropped) | `"TxDropped"` | `wait`, `send` | a transaction that will not be mined |
| [`Tx.Unsupported`](#txunsupported) | `"TxUnsupported"` | `plan`, `submit`, `send`, `simulate` | nothing |
| [`Tx.Partial`](#txpartial) | `"TxPartial"` | `submit`, `send` | the transactions in `sent` |
| [`Signer.Rejected`](/reference/signer) | `"SignerRejected"` | `submit`, `send` | nothing: the user refused |
| [`Signer.Error`](/reference/signer#failures) | `"SignerError"` | `plan`, `submit`, `wait`, `send` | nothing from `plan` and `submit`. From a wait, [nobody could say](#after-a-failure) |
| [`AbiError`](/reference/errors/abi-error) | `"AbiError"` | `submit`, `send` | nothing: a call did not encode |
| [`Transport.UnknownChain`](/reference/transport/chains#unknownchain) | `"TransportUnknownChain"` | `wait` | not this wait's to say: what was submitted is on another chain |
| [`RpcError`](/reference/errors/rpc-error) | `"RpcError"` | all | see below |
| [`TransportError`](/reference/errors/transport-error) | `"TransportError"` | all | see below |

`Tx.Failure<E>` is what [`Tx.send`](/reference/tx/send) fails with: all of them but
`TransportUnknownChain`, since a send waits on the transport it has just submitted on. `E` is
the errors the calls declare.

Each failure of a send is a plain class, no Schema, and
[`Err.schema(C)`](/reference/err/schema) is its Schema: `Err.schema(Tx.Dropped)`,
`Err.schema(Signer.Rejected)`. `Transport.Error` is a Schema already. Declared in the failure of
a command, each is written as its tag and its fields, and read back as an instance of its
class.
`new` checks nothing: with fields of their types, it never throws. A `Tx.Reverted` reads its
reason with the errors you list: see [`Tx.Reverted.schema`](#txrevertedschema).

A `Transport.Error` from `submit` means the signer could not hand the transaction over. A local
signer has then given its nonce back, or sent the same bytes again for two minutes: see
[`Signer.Nonces`](/reference/signer/nonces#what-the-node-answered). From `wait`, it means the
node could not say where the transaction stands, and the transaction may still be mined: wait
again. From [`Tx.receipt`](/reference/tx/receipt) it means the same: ask again.

## After a failure

Whether to sign again depends on what the failure says of what was sent.

| Failure | What it says | Then |
| --- | --- | --- |
| `Tx.Reverted`, `Tx.Dropped` | it is over: in a block and reverted, or never to be in one. Nothing is still on its way | sign again, if it is still wanted |
| `Signer.Rejected`, `Tx.Unsupported` | nothing was sent | sign again, or another way |
| `Tx.Partial` | a part was sent: the transactions in `sent` | wait for `sent`, then send the calls from `failedAt` on |
| `RpcError`, `TransportError`, `Transport.UnknownChain`, `Signer.Error`, from a wait | nobody could say where it stands. It may still be mined | wait again. Do not sign again |

A wallet that does not know a batch is of the last kind: `Signer.Error` `"UnknownBatch"`. It is
not the wallet that took the batch, or it has forgotten it, and neither says the batch is over.

## Tx.isOutcome

`Tx.isOutcome(error)` is the first row of that table: `true` for `Tx.Reverted` and
`Tx.Dropped`, which say how a wait ended. Anything else from a wait means nobody could tell,
and waiting again may see what was sent mined.

```ts {7-8}
import { Effect, Schedule } from "effect";
import { Err, Tx } from "@ethect/core";

const settled = (pending: Tx.Pending, step: Tx.Step) =>
  Tx.wait(pending, { errors: Err.of(step.calls) }).pipe(
    Effect.retry({
      // reverted or dropped is the answer. Anything else: nobody could tell, ask again
      while: (error) => !Tx.isOutcome(error),
      schedule: Schedule.spaced("3 seconds"),
    }),
  );
```

It is a type guard: where it is `true`, the failure is a `Tx.Reverted` or a `Tx.Dropped`, with
the errors the calls declare.

| Signature | Gives |
| --- | --- |
| `(error: unknown) => error is Tx.Reverted<unknown> \| Tx.Dropped` | whether `error` is either of the two, by its `_tag` |

`Tx.send` submits and waits. An `RpcError`, a `TransportError` or a `Signer.Error` from it does
not say which half failed. A program that must not sign twice keeps the `Tx.Pending` of
[`Tx.submit`](/reference/tx/submit) and [waits](/reference/tx/wait) for it itself.

## Tx.Reverted

A call reverted: in its block, or before anything was sent.

| Field | Type | Holds |
| --- | --- | --- |
| `reason` | `E \| Revert.Revert` | why: one of the errors of the calls, or a plain [`Revert`](/reference/revert) |
| `call` | `number`, optional | which call, when it is known: its index among the calls given to the function that failed |
| `receipts` | `ReadonlyArray<Receipt>` | what is in a block, the reverted transaction included. Empty when nothing was sent |
| `cause` | [`RpcError`](/reference/errors/rpc-error), optional | what the node said of a call that failed and did not revert, such as one that ran out of gas |
| `message` | `string` | `The call at index 1 reverted: ` and the message of the reason. With a `cause`, what the node said follows |

```ts {7-9}
import { Effect } from "effect";
import { type Call, type Revert, Tx } from "@ethect/core";

const why = <E extends { readonly _tag: string }>(call: Call.Call<unknown, E>) =>
  Tx.send(call).pipe(
    Effect.catchTag("TxReverted", (error) => {
      const reason: E | Revert.Revert = error.reason;
      // nothing sent when the estimate found it, one reverted receipt when a block did
      return Effect.succeed([reason._tag, error.receipts.length] as const);
    }),
  );
```

| From | When | `call` | `receipts` |
| --- | --- | --- | --- |
| `Tx.submit` | a local signer estimates, and a call would revert | its index | empty |
| `Tx.wait`, on `Tx.Transactions` | a transaction is in a block, reverted | its index among the hashes | every receipt of the wait |
| `Tx.wait`, on a hash or a handle | the same | none | every receipt of the wait |
| `Tx.receipt` | the same | none | the receipt of the transaction |
| `Tx.send` | either of the two | its index among the calls sent | those of the signatures before, then the above |
| `Tx.simulate` | a call fails as the calls are run | its index | empty |

`call` counts among the calls given to the function that failed. `Tx.wait(pending)` is given
the transactions of one signature: its `call` is an index among the calls of that step.
`Tx.send` is given every call: its `call` is an index in that list, whatever the steps were. A
program that plans and waits step by step adds the calls of the steps before.

The reason of a batch is the wallet's. A wallet runs several calls as one with code of its own,
and a batch that reverts reverts with what that code gives. So the `reason` may be a
[`Revert.Unknown`](/reference/revert#what-is-unknown) even when the error of the contract is
declared. [`TestWallet`](/reference/testing/test-wallet) reverts with the index of the call
that failed, as 32 bytes, followed by what that call reverted with.

A `cause` comes from a [simulation](/reference/tx/simulate#behavior) with `eth_simulateV1`
alone: there the node answers for each call, and says why one failed when it did not revert.
A revert has no `cause`: its `reason` holds what the node said. What the node said ends the
`message`:

```text
The call at index 1 reverted: Reverted without data (the node said: out of gas)
```

### Tx.Reverted.schema

`Tx.Reverted.schema(errors)` is the Schema of a revert whose reason is one of `errors`, or a
plain [`Revert`](/reference/revert). A custom error is known by its class: a revert crosses a
wire with its reason only when the class of the reason is listed. `errors` are the Schemas of
the classes, [`Err.schema`](/reference/err/schema) of each: a program that sends ships none of
the machinery of custom errors.

```ts {11,14,18}
import { Schema } from "effect";
import { Abi, Err, Tx } from "@ethect/core";

class EnforcedPause extends Err.make("EnforcedPause", {}) {}
class ExceededMaxDeposit extends Err.make("ERC4626ExceededMaxDeposit", {
  receiver: Abi.address,
  assets: Abi.uint256,
  max: Abi.uint256,
}) {}

const DepositReverted = Tx.Reverted.schema([EnforcedPause, ExceededMaxDeposit].map(Err.schema));
const Json = Schema.toCodecJson(DepositReverted);

const written = Schema.encodeSync(Json)(
  new Tx.Reverted({ reason: new EnforcedPause({}), call: 1, receipts: [] }),
);
// { _tag: "TxReverted", reason: { _tag: "EnforcedPause" }, call: 1, receipts: [] }
const read = Schema.decodeUnknownSync(Json)(written);
read.reason instanceof EnforcedPause; // true
```

The errors of calls are [`Err.of(calls)`](/reference/err/of#the-schema-of-a-revert):
`Tx.Reverted.schema(Err.of(calls).map(Err.schema))`. `Err.schema(Tx.Reverted)` is the Schema
that lists no error.

| The reason | Written as | Read back as |
| --- | --- | --- |
| an error the list names | its tag and its fields, [by their Solidity types](/reference/err/schema#how-a-field-is-written) | an instance of its class |
| a `Revert.Reason`, a `Revert.Panic`, a `Revert.Unknown` | [its tag and its fields](/reference/revert#as-a-schema) | the same |
| a custom error the list does not name | a `Revert.Unknown`: its `selector`, and as `data` the revert data it was read from | a `Revert.Unknown`. [`Err.decode`](/reference/err/decode) reads its `data` as the error |
| a reason no `Err.make` class built | a `Revert.Unknown` whose `selector` and `data` are `0x` | the same |

| Field | Written as |
| --- | --- |
| `reason` | as above |
| `call` | a number, when there is one |
| `receipts` | as a node writes them: quantities in hex, addresses in EIP-55 |
| `cause` | its own class, an [`RpcError`](/reference/errors/rpc-error#as-a-schema) |
| `message` | not written: it is made from the fields, on either side |

| Type | Is |
| --- | --- |
| `Tx.RevertedSchema<E>` | what `Tx.Reverted.schema` gives: `Schema.Codec<Tx.Reverted<E>, Tx.RevertedEncoded>`. `E` is the union of the instances of the classes listed |
| `Tx.RevertedEncoded` | a `Tx.Reverted` as its Schema encodes it: `_tag`, `reason`, `call`, `receipts`, `cause`. `Schema.toCodecJson` writes each `bigint` in it as a decimal string |
| `Tx.ReasonEncoded` | its `reason` as the Schema encodes it: `{ _tag }` and the fields of the error |

## Tx.Dropped

A transaction left the mempool, another one took its nonce, or a wallet gave up on a batch.

| Field | Type | Holds |
| --- | --- | --- |
| `transaction` | [`Hash.Hash`](/reference/primitives/hash), optional | the transaction that will not be mined. Absent for a wallet batch |
| `replacedBy` | `Hash.Hash`, optional | the transaction that took its nonce, when it was found |
| `receipts` | `ReadonlyArray<Receipt>` | what was mined before it |
| `message` | `string` | built from the two hashes |

Its `receipts` are written as a node writes them: quantities in hex, addresses in EIP-55. Its
`message` is not written: it is made from the hashes, on either side.

```json
{ "_tag": "TxDropped", "transaction": "0xabab…", "replacedBy": "0xcdcd…", "receipts": [] }
```

| When | `transaction` | `replacedBy` |
| --- | --- | --- |
| another call took its nonce: a cancellation | its hash | the hash that took it |
| its nonce was taken before the wait began | its hash | absent |
| the node never heard of the hash: three heads in a row, and two minutes | its hash | absent |
| a signer says its handle was dropped | absent | absent |

A fee bump is not a failure: the same call under another hash is
[followed](/reference/tx/wait#a-transaction-that-is-replaced).

A wallet says a batch is dropped with a status from 400 to 499. A wallet that does not know
the batch, error 5730, says nothing of it: that is `Signer.Error` `"UnknownBatch"`, and the
batch [may still be mined](#after-a-failure).

## Tx.Unsupported

The signer, or the node, cannot do what was asked. Nothing was sent.

| Field | Type | Holds |
| --- | --- | --- |
| `reason` | see below | what cannot be done |
| `message` | `string` | given by whoever refused, with what it answered |

| `reason` | Means | Then |
| --- | --- | --- |
| `"atomic"` | several calls cannot go as one: the signer does not batch, the batch is too large, or it has transaction fields | plan with `batch: "never"`, as `Tx.send` does under `"auto"` |
| `"upgradeRejected"` | the user declined the upgrade of the account that a batch needs | the same |
| `"capability"` | the wallet lacks a capability that is not `optional` | mark it `optional`, or tell the user |
| `"gas"` | the gas of calls sent together cannot be measured: the node has no `eth_simulateV1` | set `transaction.gas`, or send one per call |
| `"signing"` | the signer cannot sign this: a transaction type, or a signature without sending | use another signer |
| `"simulation"` | the node can simulate the calls neither way | [`Tx.simulate`](/reference/tx/simulate) |

## Tx.Partial

Some of the calls went out before one was refused. Only a signer that sends several calls as
several transactions fails this way: a local key.

| Field | Type | Holds |
| --- | --- | --- |
| `sent` | [`Tx.Transactions`](/reference/tx/wait#txtransactions) | what did go out: it can be waited for |
| `failedAt` | `number` | the first call that did not |
| `message` | `string` | given by the signer, with what the node answered |

Its `sent` is written as [`Tx.pendingSchema`](/reference/tx/wait#txpendingschema) writes a
pending, which is the data [`Tx.toJson`](/reference/tx/wait#txtojson) writes. A `Tx.Handle`
is not read as `sent`: only transactions go out one by one. Its `message` is written as it is.

```json
{"_tag":"TxPartial","sent":{"_tag":"Transactions","hashes":["0x5e…"],"nonces":[7],"fields":[{"nonce":7,"gas":"0x5208"}],"from":"0xf39F…","chainId":1},"failedAt":1,"message":"…"}
```

```ts {7-11}
import { Effect } from "effect";
import { type Call, Tx } from "@ethect/core";

const sendAll = (calls: ReadonlyArray<Call.Call<unknown, unknown>>) =>
  Tx.send(calls).pipe(
    Effect.catchTag("TxPartial", (error) =>
      // the calls before `failedAt` are on their way: their receipts, then what is left to send
      Effect.map(
        Tx.wait(error.sent),
        (receipts) => [receipts, calls.slice(error.failedAt)] as const,
      ),
    ),
  );
```
