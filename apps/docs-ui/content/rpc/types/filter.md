---
title: Filter
description: A log filter. It says which logs to match by contract and by topics, over a range of blocks or in one block.
---

A log filter: which logs to match, by contract and by topics, over a range of blocks or in one
block.

```ts {8-13}
import { Effect } from "effect";
import { Address, Hash } from "@ethect/core";
import { Eth, type Filter } from "@ethect/core/rpc";

const TOKEN = Address.makeUnsafe("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");

const logs = Effect.gen(function* () {
  const filter: Filter.Filter = {
    address: TOKEN,
    topics: [Hash.keccak256Utf8("Transfer(address,address,uint256)")],
    fromBlock: 19_000_000n,
    toBlock: 19_000_100n,
  };
  return yield* Eth.getLogs(filter);
});
```

A filter is a plain object. Every field is optional.

## Schemas

| Schema | Type | Describes | Used by |
| --- | --- | --- | --- |
| `Filter.schema` | `Filter.Filter` | a log filter | [`Eth.getLogs`](/rpc/eth/get-logs), [`Eth.newFilter`](/rpc/eth/filters#newfilter) |
| `Filter.topicsSchema` | `Filter.Topics` | the topics to match, by position | the `topics` field |

[`Eth.subscribe.logs`](/rpc/eth/subscribe/logs) takes the `address` and `topics` of a
filter, without the block fields.

## Fields

| Field | Type | Notes |
| --- | --- | --- |
| `address` | `Address \| ReadonlyArray<Address>` (optional) | the contract or contracts that emitted the log |
| `topics` | `Filter.Topics` (optional) | the topics to match, by position |
| `fromBlock` | `bigint \| BlockId.Tag` (optional) | the first block of the range |
| `toBlock` | `bigint \| BlockId.Tag` (optional) | the last block of the range |
| `blockHash` | `Hash` (optional) | the one block to search, instead of a range |

A tag is one of `"latest"`, `"earliest"`, `"pending"`, `"safe"` and `"finalized"`. See
[`BlockId`](/rpc/types/block-id).

## Topics

`Filter.Topics` is a `ReadonlyArray<Hash | ReadonlyArray<Hash> | null>`. The entry at a
position constrains the topic of the log at that position.

| Entry | Matches |
| --- | --- |
| a hash | that topic |
| an array of hashes | any one of them |
| `null` | any topic |

```ts {11-15}
import { Effect } from "effect";
import { Address, Hash } from "@ethect/core";
import { type Filter } from "@ethect/core/rpc";

const ALICE = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const BOB = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

const topics = Effect.gen(function* () {
  const pad = (address: Address.Address): Hash.Hash =>
    `0x${address.slice(2).padStart(64, "0")}`;
  const topics: Filter.Topics = [
    Hash.keccak256Utf8("Transfer(address,address,uint256)"),
    null, // from: anyone
    [pad(ALICE), pad(BOB)], // to: one or the other
  ];
  return topics;
});
```

The first topic of an event is the Keccak-256 hash of its signature. Each indexed argument is a
topic of its own, as a 32-byte word.

## Behavior

- **No range means the latest block.** A filter without `fromBlock`, `toBlock` or `blockHash`
  matches the logs of the latest block only.
- **A range or a block hash.** A node rejects a filter that has `blockHash` together with
  `fromBlock` or `toBlock`.
- **Topics are 32 bytes.** A shorter hash is refused by the schema, and nothing is sent. Pad an
  address or a number on the left.
- **Trailing positions are free.** A log with more topics than the filter has entries still
  matches.
- **No block object.** `fromBlock` and `toBlock` take a number or a tag, not the object form
  that names a block by hash. Use `blockHash` for that.
