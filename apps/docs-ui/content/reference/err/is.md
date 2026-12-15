---
title: Err.is
description: Whether a definition is an error class that Err.make built. It tells apart the definitions of a record read from an ABI that is not as const.
---

Whether a definition is an error class that [`Err.make`](/reference/err/make) built. It tells
apart the definitions of a record whose keys may hold any kind: one read from an ABI that is
not `as const`.

## Usage

```ts {7,10}
import { Abi, Err, type Hex } from "@ethect/core";

declare const abi: ReadonlyArray<unknown>; // read from a file, or sent by a server

const Loaded = Abi.fromJson(abi);
// every error of the ABI
const errors = Object.values(Loaded).filter(Err.is);

// revert data, as one of them, or as a plain revert
const explain = (data: Hex.Hex) => Err.decode(errors, data)._tag;
```

An ABI the program reads, from a file or from a server, is not known to the types. Each key of
its record holds any [`Contract.Definition`](/reference/contract#types), or nothing. `Err.is`
narrows it to an error: a class to give to [`Err.decode`](/reference/err/decode), or to
catch by its tag.

## Returns

`definition is Err.Any`

`true` for an error class: one of `Err.make`, a class that extends one, or one of
[`Abi.parse`](/reference/abi/parse) or [`Abi.fromJson`](/reference/abi/from-json).

## Parameters

### definition

- **Type:** `unknown`

What a key holds, or any value.

## Behavior

- **It reads the mark `Err.make` puts on its class**, not `typeof`: to JS, a function, an event
  class and an error class are all functions.
- **A class `Err.make` did not build is no error.** `Err.is` is `false` for it: it has no
  selector, and no revert decodes as it. [`Contract.make`](/reference/contract#make) leaves it
  out of the record, as it does any value that is no definition.
- **An error that was thrown is no error class.** `Err.is` takes the class, not one of its
  instances.
- **Nothing throws.** Any value is taken, `undefined` included: a key the record does not have.
