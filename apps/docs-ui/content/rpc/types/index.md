---
title: Types
description: The wire types. What a node or wallet sends and receives, each as an Effect Schema with the TypeScript type it decodes to.
---

The wire types: what a node or wallet sends and receives. Each is a module that exports an
Effect `Schema` and the TypeScript type it decodes to. They belong to the
[JSON-RPC layer](/rpc) and are imported from `@ethect/core/rpc`.

```ts {6}
import { Effect } from "effect";
import type { Receipt } from "@ethect/core/rpc";
import { Eth } from "@ethect/core/rpc";

// Name a type in your own signatures.
const failed = (receipt: Receipt.Receipt): boolean => receipt.status === "reverted";

const check = (hash: `0x${string}`) =>
  Effect.map(Eth.getTransactionReceipt(hash), (receipt) =>
    receipt === null ? undefined : failed(receipt),
  );
```

## Naming

Every module follows the same pattern.

| Export | Is | Example |
| --- | --- | --- |
| `X.schema` | the schema of the module's main shape | `Receipt.schema` |
| `X.X` | the type that schema decodes to | `Receipt.Receipt` |
| `X.nameSchema` | the schema of another shape of the module | `Block.headerSchema`, `Receipt.statusSchema` |
| `X.Name` | the type of that shape | `Block.Header`, `Receipt.Status` |

```ts
import type { Block, Transaction } from "@ethect/core/rpc";
import { Log, Receipt } from "@ethect/core/rpc";

type Header = Block.Header;
type Eip1559 = Transaction.Eip1559;

Receipt.schema; // decodes a receipt
Log.schema; // decodes a log
```

## Conventions

The same rules hold for every type. [Values on the wire](/rpc/guides/values) explains them.

| On the wire | In code |
| --- | --- |
| a large quantity: wei, gas, a block number, a timestamp | `bigint` |
| a small quantity: a chain id, a nonce, an index, a count | `number` |
| an address | [`Address.Address`](/reference/primitives/address), lowercase, and sent in its EIP-55 form |
| a hash, bytes | `` `0x${string}` `` |
| a type or status code | a name: `"eip1559"`, `"success"` |
| a field a node may omit or send as `null` | an optional field |
| a field that is `null` in a known situation | a field typed `\| null` |
| a field the schema does not know | dropped |

## Chain

| Type | Describes |
| --- | --- |
| [`Block`](/rpc/types/block) | a block: its header, with transaction hashes, or with transactions in full |
| [`BlockId`](/rpc/types/block-id) | how a call names a block: a number, a tag, or a hash object |
| [`Transaction`](/rpc/types/transaction) | a signed transaction as a node returns it, one shape per type |
| [`TransactionRequest`](/rpc/types/transaction-request) | a transaction as a caller describes it |
| [`Receipt`](/rpc/types/receipt) | what executing a transaction did |
| [`Log`](/rpc/types/log) | an event log |
| [`Filter`](/rpc/types/filter) | which logs to match |
| [`FeeHistory`](/rpc/types/fee-history) | what `eth_feeHistory` returns |
| [`AccessList`](/rpc/types/access-list) | the addresses and slots a transaction declares it touches |
| [`Authorization`](/rpc/types/authorization) | an EIP-7702 authorization |
| [`Withdrawal`](/rpc/types/withdrawal) | a validator withdrawal |
| [`Proof`](/rpc/types/proof) | a Merkle proof of an account and its storage |
| [`Account`](/rpc/types/account) | an account's state |
| [`SyncStatus`](/rpc/types/sync-status) | whether a node is syncing, and how far it is |
| [`ChainConfig`](/rpc/types/chain-config) | the fork configuration a node runs |
| [`Capabilities`](/rpc/types/capabilities) | what history a node keeps |
| [`BlockAccessList`](/rpc/types/block-access-list) | what a block read and wrote, per account |

## Execution

| Type | Describes |
| --- | --- |
| [`StateOverride`](/rpc/types/state-override) | state a call pretends is on chain |
| [`BlockOverride`](/rpc/types/block-override) | header fields a call pretends its block has |
| [`Simulate`](/rpc/types/simulate) | the payload and the result of `eth_simulateV1` |

## Tracing

| Type | Describes |
| --- | --- |
| [`Trace`](/rpc/types/trace) | the tracers a `debug_trace*` call can run |
| [`StructLog`](/rpc/types/struct-log) | the struct logger: one log per opcode |
| [`CallFrame`](/rpc/types/call-frame) | the `callTracer`: the tree of calls |
| [`Prestate`](/rpc/types/prestate) | the `prestateTracer`: the accounts touched |

## Test node

| Type | Describes |
| --- | --- |
| [`MineOptions`](/rpc/types/mine-options) | what to mine |
| [`MinedBlock`](/rpc/types/mined-block) | a mined block with what its transactions did |
| [`NodeInfo`](/rpc/types/node-info) | how a test node is set up |
| [`NodeMetadata`](/rpc/types/node-metadata) | what identifies a test node |
| [`TransactionPool`](/rpc/types/transaction-pool) | the node's transaction pool |

## Wallet

| Type | Describes |
| --- | --- |
| [`WalletChain`](/rpc/types/wallet-chain) | a chain as an app describes it to a wallet |
| [`WatchAsset`](/rpc/types/watch-asset) | a token an app suggests a wallet track |
| [`Permission`](/rpc/types/permission) | a wallet permission |
| [`PermissionGrant`](/rpc/types/permission-grant) | permissions for a session key or account |
| [`Calls`](/rpc/types/calls) | a batch of calls for a wallet to send |
| [`CallsStatus`](/rpc/types/calls-status) | the status of a batch |
| [`WalletCapabilities`](/rpc/types/wallet-capabilities) | the optional features of a wallet |
| [`WalletAsset`](/rpc/types/wallet-asset) | the assets a wallet holds for an account |
| [`SubAccount`](/rpc/types/sub-account) | an account owned by a wallet's main account |

## Using a schema directly

A schema decodes data that did not come through a method, and encodes native values back to
the wire.

```ts {5,8}
import { Effect, Schema } from "effect";
import { Block } from "@ethect/core/rpc";

const decodeHeader = (json: unknown) =>
  Schema.decodeUnknownEffect(Block.headerSchema)(json);
// Effect<Block.Header, Schema.SchemaError>

const encodeHeader = Schema.encodeEffect(Block.headerSchema);
// (header: Block.Header) => Effect<the wire object, Schema.SchemaError>
```

To add the fields of your chain to a type, see
[A wider result](/rpc/guides/custom-methods#a-wider-result).
