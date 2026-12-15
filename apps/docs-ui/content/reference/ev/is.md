---
title: Ev.is
description: Whether a definition is an event class that Ev.make built. It tells apart the definitions of a record read from an ABI that is not as const.
---

Whether a definition is an event class that [`Ev.make`](/reference/ev/make) built. It tells
apart the definitions of a record whose keys may hold any kind: one read from an ABI that is
not `as const`.

## Usage

```ts {8}
import { Abi, Ev } from "@ethect/core";
import type { Receipt } from "@ethect/core/rpc";

declare const abi: ReadonlyArray<unknown>; // read from a file, or sent by a server

const Loaded = Abi.fromJson(abi);
// every event of the ABI
const events = Object.values(Loaded).filter(Ev.is);

// the logs of a receipt, as any of them
const decoded = (receipt: Receipt.Receipt) => Ev.decode(events, receipt.logs);
```

An ABI the program reads, from a file or from a server, is not known to the types. Each key of
its record holds any [`Contract.Definition`](/reference/contract#types), or nothing. `Ev.is`
narrows it to an event: a class to give to [`Ev.decode`](/reference/ev/decode),
[`Ev.logs`](/reference/ev/logs) or [`Ev.watch`](/reference/ev/watch).

## Returns

`definition is Ev.Any`

`true` for an event class: one of `Ev.make`, a class that extends one, or one of
[`Abi.parse`](/reference/abi/parse), [`Abi.fromJson`](/reference/abi/from-json) or a
standard, such as `Erc20.Transfer`.

## Parameters

### definition

- **Type:** `unknown`

What a key holds, or any value.

## Behavior

- **It reads the mark `Ev.make` puts on its class**, not `typeof`: to JS, a function, an event
  class and an error class are all functions.
- **A decoded event is no event class.** `Ev.is` takes the class, not one of its instances.
- **Nothing throws.** Any value is taken, `undefined` included: a key the record does not have.
- **An event that does not parse is still an event.** It decodes nothing:
  see [`Abi.fromJson`](/reference/abi/from-json#behavior).
