---
title: Debug.traceCall
description: Runs a call without sending a transaction and traces it, on the state of a block you name, with state and block overrides if you give them.
---

Runs a call without sending a transaction and traces it, on the state of a block you name, with
state and block overrides if you give them.

## Usage

```ts {11}
import { Effect } from "effect";
import { FetchHttpClient } from "effect/http";
import { Address, Transport } from "@ethect/core";
import { anvil } from "@ethect/core/chains";
import { Debug } from "@ethect/core/rpc";

const FROM = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const program = Effect.gen(function* () {
  const trace = yield* Debug.traceCall({ from: FROM, to: TO, value: 1n }, "latest");
  return { gas: trace.gas, failed: trace.failed, logs: trace.structLogs.length };
});

const traced = await program.pipe(
  Effect.provide(Transport.layer(anvil)),
  Effect.provide(FetchHttpClient.layer),
  Effect.runPromise,
);
// { gas: 21000, failed: false, logs: 0 }
```

A transfer to an account without code runs no opcode, so the struct logger has nothing to log.
The examples below leave the transport out.

### With a tracer

The third argument is the options. They select the [tracer](/rpc/debug/tracers), as for
[`Debug.traceTransaction`](/rpc/debug/trace-transaction).

```ts {6-8}
import { Debug } from "@ethect/core/rpc";
import type { TransactionRequest } from "@ethect/core/rpc";

// Effect<CallFrame.CallFrame, …>: the calls the request would make
const calls = (request: TransactionRequest.TransactionRequest) =>
  Debug.traceCall(request, "latest", {
    tracer: "callTracer",
    tracerConfig: { withLog: true },
  });
```

### On overridden state

`stateOverrides` changes accounts for the duration of the call. Here it puts code at an address
that has none.

```ts {9-11}
import { Effect } from "effect";
import { Address } from "@ethect/core";
import { Debug } from "@ethect/core/rpc";

const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const opcodes = Effect.gen(function* () {
  const trace = yield* Debug.traceCall({ to: TO }, "latest", {
    // runtime code that returns the block number:
    // NUMBER PUSH0 MSTORE PUSH1 32 PUSH0 RETURN
    stateOverrides: { [TO]: { code: "0x435f5260205ff3" } },
  });
  return trace.structLogs.map((log) => log.op);
  // ["NUMBER", "PUSH0", "MSTORE", "PUSH1", "PUSH0", "RETURN"]
});
```

### In an overridden block

`blockOverrides` changes fields of the block the call runs in.

```ts {11}
import { Effect } from "effect";
import { Address } from "@ethect/core";
import { Debug } from "@ethect/core/rpc";

const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const output = Effect.gen(function* () {
  const frame = yield* Debug.traceCall({ to: TO }, "latest", {
    tracer: "callTracer",
    stateOverrides: { [TO]: { code: "0x435f5260205ff3" } },
    blockOverrides: { number: 100n },
  });
  return frame.output;
  // "0x0000000000000000000000000000000000000000000000000000000000000064"
});
```

The code returns the block number, and the call sees block `100`.

### Before a transaction of the block

By default the call runs on the state the block left. `txIndex` runs it on the state a
transaction of that block ran on instead: `0` is the state before the first one.

```ts {8}
import { Debug } from "@ethect/core/rpc";
import type { TransactionRequest } from "@ethect/core/rpc";

const before = (request: TransactionRequest.TransactionRequest, block: bigint) =>
  Debug.traceCall(request, block, {
    tracer: "prestateTracer",
    // on the state the first transaction of the block ran on
    txIndex: 0,
  });
```

## Returns

[`Effect<StructLog.Trace, Method.Error, Transport>`](/rpc/method#calling-a-method)

That is the type without options, a [`StructLog.Trace`](/rpc/types/struct-log). With a
`tracer`, the success type is the one that tracer has: the table is on
[`Debug.traceTransaction`](/rpc/debug/trace-transaction#returns).

## Parameters

### request

- **Type:** [`TransactionRequest.TransactionRequest`](/rpc/types/transaction-request)

The call to trace, as for [`Eth.call`](/rpc/eth/call). Without `from`, the zero address
is the caller.

```ts {9}
import { Effect } from "effect";
import { Address } from "@ethect/core";
import { Debug } from "@ethect/core/rpc";

const FROM = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const TO = Address.makeUnsafe("0x5FbDB2315678afecb367f032d93F642f64180aa3");

const trace = Effect.gen(function* () {
  const request = { from: FROM, to: TO, data: `0x${"07".padStart(64, "0")}` } as const;
  return yield* Debug.traceCall(request, "latest");
});
```

### block (optional)

- **Type:** [`BlockId.BlockId`](/rpc/types/block-id)

The block whose state the call runs on: a number, a tag or an object that names the block by
hash. Left out, the param is not sent: see
[Naming a block](/rpc/guides/calling-methods#naming-a-block).

```ts {5}
import { Debug } from "@ethect/core/rpc";
import type { TransactionRequest } from "@ethect/core/rpc";

const atBlock = (request: TransactionRequest.TransactionRequest) =>
  Debug.traceCall(request, 19_000_000n);
```

### options (optional)

- **Type:** an object, whose fields depend on the tracer

The options of [`Debug.traceTransaction`](/rpc/debug/trace-transaction#options-optional),
plus three fields that only a call has.

| Field | Type | Description |
| --- | --- | --- |
| `stateOverrides` | [`StateOverride`](/rpc/types/state-override) (optional) | accounts to change for the call: balance, nonce, code, storage |
| `blockOverrides` | [`BlockOverride`](/rpc/types/block-override) (optional) | fields of the block the call runs in |
| `txIndex` | `number` (optional) | run the call before that transaction of the block, and not after the last |

```ts {7-10}
import { Address } from "@ethect/core";
import { Debug } from "@ethect/core/rpc";

const FROM = Address.makeUnsafe("0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045");
const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const funded = Debug.traceCall({ from: FROM, to: TO, value: 10n ** 18n }, "latest", {
  tracer: "callTracer",
  stateOverrides: { [FROM]: { balance: 2n * 10n ** 18n } },
});
```

## Behavior

- **Options need a block.** The options are the third param, so the block has to be given
  before them: pass `"latest"`. `Debug.traceCall(request, undefined, options)` compiles, and
  fails with a [`CodecError`](/reference/errors/codec-error) before anything is sent.
- **Nothing is sent to the chain.** The call runs and its effects are discarded, as with
  [`Eth.call`](/rpc/eth/call).
- **A revert is a result, not a failure.** Where `Eth.call` fails with `ExecutionReverted`,
  `Debug.traceCall` succeeds: the struct logger reports `failed: true` with the revert data in
  `returnValue`, and `callTracer` puts `error: "execution reverted"` and the data in `output`.
- **Struct logs without a flag.** anvil traces a call as it runs it, so `structLogs` is filled
  on a default node. The `--steps-tracing` flag only matters for mined transactions.
- **Override names are plural here.** The fields are `stateOverrides` and `blockOverrides`,
  inside the options. [`Eth.call`](/rpc/eth/call) takes its overrides as params of
  their own.

## Errors

The three [errors](/reference/errors) every method can fail with. The cases specific to this
method, as anvil 1.9 reports them:

| Error | Reason | When |
| --- | --- | --- |
| `RpcError` | `InvalidParams` | the block number is above the chain's head |
| `RpcError` | `InvalidParams` | `txIndex` is not a position of the block |
| `RpcError` | `InvalidParams` | `tracer` is `"4byteTracer"`: anvil counts selectors for a mined transaction, not for a call |
| `CodecError` | `on: "params"` | options are given without a block: nothing is sent |

## JSON-RPC method

`debug_traceCall`
