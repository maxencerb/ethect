---
title: Transactions (Tx)
description: Sending calls as transactions, in four functions. plan says how many signatures the calls take, submit asks for one, wait follows it into a block, and send is the three together. receipt says where one transaction stands now.
---

Sending [calls](/reference/call) as transactions, in four functions. `plan` says how many
signatures the calls take, `submit` asks for one, `wait` follows what was submitted into a
block, and `send` is the three together. `receipt` says where one transaction stands now, and
waits for nothing. A [`Signer`](/reference/signer) signs, the transport follows what was sent,
and every failure is a value with a `message`.

```ts
import { Effect } from "effect";
import { type Call, Tx } from "@ethect/core";

const four = (calls: ReadonlyArray<Call.Call<unknown, unknown>>) =>
  Effect.gen(function* () {
    const steps = yield* Tx.plan(calls); // one step per signature. Nothing is signed
    for (const step of steps) {
      const pending = yield* Tx.submit(step); // one signature. Hashes, or an id of the wallet
      yield* Tx.wait(pending); // in a block, as deep as asked
    }
    return yield* Tx.send(calls); // all of it, in one line
  });
```

| Export | Kind | Description |
| --- | --- | --- |
| [`Tx.send(calls, options?)`](/reference/tx/send) | function | All of it: `plan`, then `submit` and `wait` for each signature. One call gives a receipt, several give the receipts in order. |
| [`Tx.plan(calls, options?)`](/reference/tx/plan) | function | How many signatures the calls take, and what is in each. Asks nothing of the user. |
| [`Tx.submit(step, options?)`](/reference/tx/submit) | function | One signature: a step, or calls to sign as one. Hands them to the network and does not wait. |
| [`Tx.wait(pending, options?)`](/reference/tx/wait) | function | Waits for what was submitted to be in a block, as deep as asked. Fails if it reverted. |
| [`Tx.receipt(hash, options?)`](/reference/tx/receipt) | function | Where one transaction stands now, in one request: its receipt, or none when it is in no block. Waits for nothing. |
| [`Tx.toJson(pending)`](/reference/tx/wait#txtojson) | function | What a signer answered, as text: for local storage, a cookie, a database. |
| [`Tx.fromJson(text)`](/reference/tx/wait#txfromjson) | function | The pending a text holds, or none. It never throws. |
| [`Tx.pendingSchema`](/reference/tx/wait#txpendingschema) | schema | The schema of a pending, for data of your own: a field of a command or a message. It encodes the data `Tx.toJson` writes. |
| [`Tx.simulate(calls, options?)`](/reference/tx/simulate) | function | Runs the calls in order, each seeing the ones before it. Sends nothing and needs no signer. |
| [`Tx.Broadcast`](/reference/tx/broadcast) | reference | How the bytes a local signer signed reach the network. |
| [`Tx.Reverted`](/reference/tx/failures#txreverted) | error | A call reverted, on chain or before anything was sent. `reason` is typed by the errors given. [`Tx.Reverted.schema(errors)`](/reference/tx/failures#txrevertedschema) is its Schema, with the errors it may be. |
| [`Tx.Dropped`](/reference/tx/failures#txdropped) | error | A transaction left the mempool, another one took its nonce, or a wallet gave up on a batch. |
| [`Tx.Unsupported`](/reference/tx/failures#txunsupported) | error | The signer cannot do what was asked. `reason` says what. |
| [`Tx.Partial`](/reference/tx/failures#txpartial) | error | Some of the calls went out before one was refused. `sent` has them. |
| [`Tx.isOutcome(error)`](/reference/tx/failures#txisoutcome) | function | Whether a failed wait said how it ended: `Tx.Reverted` or `Tx.Dropped`. Anything else means nobody could tell. |
| [`Tx.Failure<E>`](/reference/tx/failures) | type | Everything sending can fail with. `E` is the errors the calls declare. |
| [`Tx.RevertedSchema<E>`](/reference/tx/failures#txrevertedschema) | type | What `Tx.Reverted.schema` gives: the Schema of a `Tx.Reverted<E>`. |
| [`Tx.RevertedEncoded`](/reference/tx/failures#txrevertedschema) | type | A `Tx.Reverted` as its Schema encodes it. |
| [`Tx.ReasonEncoded`](/reference/tx/failures#txrevertedschema) | type | Its `reason` as the Schema encodes it: `{ _tag }` and the fields of the error. |
| [`Tx.Fields`](/reference/tx/submit#txfields) | type | Transaction fields to set instead of leaving them to the wallet or to an estimate: `nonce`, `gas`, the fees, `accessList`, `type`. |
| [`Tx.Step`](/reference/tx/plan#txstep) | type | One thing to sign, as `plan` decided it. Today a `Tx.Step.Calls`: `calls`, `atomic`, `from`, `chainId`. |
| [`Tx.Pending`](/reference/tx/wait#txpending) | type | What a signer answered, as plain data: `Tx.Transactions` or `Tx.Handle`. |
| [`Tx.Transactions`](/reference/tx/wait#txtransactions) | type | Transaction hashes, one per call, with their sender and chain. With a local key, what each went out with: its nonce, its gas and its fees. |
| [`Tx.Handle`](/reference/tx/wait#txhandle) | type | An id only the signer can resolve, such as a wallet batch. `Tx.Handle.Status` is where it stands. |
| [`Tx.PlanOptions`](/reference/tx/plan#parameters) | type | `batch` and `from`. |
| [`Tx.SubmitOptions`](/reference/tx/submit#parameters) | type | `from`, `id`, `capabilities` and `transaction`. |
| [`Tx.WaitOptions`](/reference/tx/wait#parameters) | type | `confirmations`, and the `errors` a revert may be. |
| [`Tx.ReceiptOptions`](/reference/tx/receipt#parameters) | type | The `errors` a revert may be. |
| [`Tx.SendOptions`](/reference/tx/send#parameters) | type | The options of the three, for `send`. |
| [`Tx.SimulateOptions`](/reference/tx/simulate#parameters) | type | `from`, `block`, `stateOverride` and `method`. |
| [`Tx.Simulation`](/reference/tx/simulate#returns) | type | What simulated calls did: `results`, and `gas` when the node gave it. |

## Failures

| Failure | `_tag` | Its `message` |
| --- | --- | --- |
| `Tx.Reverted` | `"TxReverted"` | built from `call` and `reason`: `The call at index 1 reverted: paused`. What the node said follows, when there is a `cause` |
| `Tx.Dropped` | `"TxDropped"` | built from `transaction` and `replacedBy` |
| `Tx.Unsupported` | `"TxUnsupported"` | given by the signer |
| `Tx.Partial` | `"TxPartial"` | given by the signer |

Sending also fails with [`Signer.Rejected`](/reference/signer),
[`Signer.Error`](/reference/signer), [`AbiError`](/reference/errors/abi-error) and
[`Transport.Error`](/reference/transport#types). `Tx.receipt` fails with `Tx.Reverted` and
`Transport.Error` only. `Tx.wait` alone fails with
[`Transport.UnknownChain`](/reference/transport/chains#unknownchain), for what was submitted on another chain. Each is on the page of the
[failures](/reference/tx/failures).

## Under the hood

::Trace

The signer signs, and the node says what is in a block. Each function has its requests on its
page.

::::Requests
:::Phase{when="`Tx.plan(calls)`"}
::Request{to="wallet" method="wallet_getCapabilities" note="for several calls: whether the wallet runs them as one. A local key is asked nothing"}
:::
:::Phase{when="`Tx.submit(step)`, with a wallet"}
::Request{to="wallet" method="eth_chainId" note="is the wallet on the chain of the step?"}
::Request{to="wallet" method="eth_sendTransaction" note="one call: a hash"}
::Request{to="wallet" method="wallet_sendCalls" note="several calls: the id of a batch"}
:::
:::Phase{when="`Tx.submit(step)`, with a local key"}
::Request{to="node" note="the fees and the gas that are not set"}
::Request{to="node" method="eth_getTransactionCount(from, &quot;pending&quot;)" note="the first time only"}
::Request{to="program" note="the transaction is signed"}
::Request{to="node" method="eth_sendRawTransaction" repeat="once per call"}
:::
:::Phase{when="`Tx.wait(pending)`"}
::Request{to="node" method="eth_getTransactionReceipt" note="asked first, one per transaction. All in a block: no block is watched"}
::Request{to="node" method="eth_getTransactionReceipt" repeat="at each head after the first" note="for a transaction that is in no block yet"}
::Request{to="wallet" method="wallet_getCallsStatus" repeat="at each head while the batch is pending" note="for a batch, asked first: only its wallet knows the id"}
:::
:::Phase{when="`Tx.receipt(hash)`"}
::Request{to="node" method="eth_getTransactionReceipt(hash)" note="once: the receipt, or none. Nothing is waited for"}
:::
::::

See [`Tx.plan`](/reference/tx/plan#under-the-hood), [`Tx.submit`](/reference/tx/submit#under-the-hood),
[`Tx.wait`](/reference/tx/wait#under-the-hood), [`Tx.receipt`](/reference/tx/receipt#under-the-hood)
and [`Tx.send`](/reference/tx/send#under-the-hood).
