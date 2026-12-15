---
title: Events (Ev)
description: Events of a contract. Each one is a class, decoded from logs, asked for over a range of blocks, or watched as it happens.
---

Events of a contract. Each one is a class whose instances are its decoded logs. Events are
decoded from the logs of a receipt, asked for over a range of blocks, or watched as they
happen.

```ts {5-9,13}
import { Abi, Ev } from "@ethect/core";
import type { Receipt } from "@ethect/core/rpc";

// event Transfer(address indexed from, address indexed to, uint256 value)
class Transfer extends Ev.make("Transfer", {
  from: Abi.indexed(Abi.address),
  to: Abi.indexed(Abi.address),
  value: Abi.uint256,
}) {}

// the transfers of a transaction, from its receipt
const transfers = (receipt: Receipt.Receipt) =>
  Ev.decode(Transfer, receipt.logs).map((event) => [event.from, event.to, event.value]);
```

| Export | Kind | Description |
| --- | --- | --- |
| [`Ev.make(name, fields)`](/reference/ev/make) | function | An event: a class to extend. Its `indexed` fields are those marked with `Abi.indexed`. |
| [`Ev.decode(events, logs)`](/reference/ev/decode) | function | Decodes logs in one pass: as one list in the order of the logs, or sorted by event when given a record. |
| [`Ev.logs(events, filter?)`](/reference/ev/logs) | function | Past events, in one array. |
| [`Ev.watch(events, options?)`](/reference/ev/watch) | function | Events as they happen, as a `Stream`. With `fromBlock`, the past ones first. |
| [`Ev.pages(events, options?)`](/reference/ev/pages) | function | Past then live, one range of blocks at a time. Each page says where it ends. |
| [`Ev.is(definition)`](/reference/ev/is) | function | Whether a definition is an event class, and not a function or an error: what tells them apart in a record read from an ABI that is not `as const`. |
| [`Ev.Source`](/reference/ev/source#source) | reference | How logs arrive. The default picks from what the transport can do. |
| [`Ev.subscription`](/reference/ev/source#subscription) | source | `eth_subscribe`: pushed by the node. |
| [`Ev.filter`](/reference/ev/source#filter) | source | `eth_newFilter`, then `eth_getFilterChanges` at every interval. |
| [`Ev.polling`](/reference/ev/source#polling) | source | `eth_getLogs` for each new block, by its hash. |
| [`Ev.Emitted`](/reference/ev/make#the-log-of-an-event) | type | What every decoded event carries: `log`, where it comes from. |
| [`Ev.Log`](/reference/ev/make#the-log-of-an-event) | type | A log that is in a block: its block, its transaction and its index are never `null`. |
| `Ev.Any` | type | Any event class. |
| [`Ev.Events`](/reference/ev/logs#events) | type | One event, or several. |
| [`Ev.Of<E>`](/reference/ev/logs#returns) | type | What the events decode to: an instance of one of them. |
| [`Ev.Filter<E>`](/reference/ev/logs#parameters) | type | Which logs to ask for: `address`, `args`, `fromBlock`, `toBlock`. |
| [`Ev.FilterError<E>`](/reference/ev/logs#errors) | type | What the indexed fields of the events fail with when a filter is encoded: the errors of their [types of your own](/reference/abi#abimaporfail), `never` for the others. |
| [`Ev.WatchOptions<E>`](/reference/ev/watch#parameters) | type | A filter without `toBlock`, with `confirmations` and `interval`. |
| [`Ev.Page<E>`](/reference/ev/pages#a-page) | type | The events of a range of blocks: `fromBlock`, `toBlock`, `hash`, `events`. |

## Under the hood

::Trace

Only the node is asked. Each function has its requests on its page.

::::Requests
:::Phase{when="`Ev.logs(events, filter)`"}
::Request{to="node" method="eth_getLogs({ address, topics, fromBlock, toBlock })" note="the range, in pieces when the node refuses it whole"}
:::
:::Phase{when="`Ev.watch(events)`"}
::Request{to="node" method="eth_subscribe(&quot;logs&quot;)" note="over a transport that pushes"}
::Request{to="node" method="eth_newFilter" note="otherwise, then `eth_getFilterChanges`"}
::Request{to="node" method="eth_getLogs" repeat="at each block" note="where the node has no filter"}
:::
:::Phase{when="`Ev.pages(events, options)`"}
::Request{to="node" method="eth_getLogs({ address, topics, fromBlock, toBlock })" note="the past, range by range"}
::Request{to="node" method="eth_getLogs({ address, topics, blockHash })" repeat="at each new block" note="the head, block by block"}
:::
:::Phase{when="`Ev.decode(events, logs)`"}
::Request{to="program" note="no request: the logs are the ones you give"}
:::
::::

See [`Ev.logs`](/reference/ev/logs#under-the-hood), [`Ev.watch`](/reference/ev/watch#under-the-hood),
[`Ev.pages`](/reference/ev/pages#under-the-hood) and [`Ev.Source`](/reference/ev/source).
