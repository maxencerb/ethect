---
title: Fn.is
description: Whether a definition is a function, and not a name several functions share, an event or an error. It tells apart the definitions of a record read from an ABI that is not as const.
---

Whether a definition is a function, and not a name several functions share, an event or an
error. It tells apart the definitions of a record whose keys may hold any kind: one read
from an ABI that is not `as const`.

## Usage

```ts {11,13}
import { Effect } from "effect";
import { Abi, Call, Fn, type Address } from "@ethect/core";

declare const loadAbi: Effect.Effect<ReadonlyArray<unknown>>;

const totalSupply = (token: Address.Address) =>
  Effect.gen(function* () {
    const Token = Abi.fromJson(yield* loadAbi);
    const definition = Token["totalSupply"];
    // no function of that name: nothing to read
    if (!Fn.is(definition)) return undefined;
    // the types cannot say that it only reads: `as Call.Read` says so
    return yield* Call.read({ to: token, data: definition() } as Call.Read); // unknown
  });
```

An ABI the program reads, from a file or from a server, is not known to the types. Each key of
its record holds any [`Contract.Definition`](/reference/contract#types), or nothing. `Fn.is`
narrows it to a function: one with a `signature` and a `selector`, that takes any arguments.

### Each kind of a record

With [`Ev.is`](/reference/ev/is) and [`Err.is`](/reference/err/is), it sorts a record by
kind. What none of the three takes is a name that several functions share.

```ts {8,10,12}
import { Abi, Err, Ev, Fn } from "@ethect/core";

declare const abi: ReadonlyArray<unknown>; // read from a file, or sent by a server

const Loaded = Abi.fromJson(abi);

// the selector of each function
const selectors = Object.values(Loaded).flatMap((one) => (Fn.is(one) ? [one.selector] : []));
// the classes of the events
const events = Object.values(Loaded).filter(Ev.is);
// the classes of the errors
const errors = Object.values(Loaded).filter(Err.is);
```

## Returns

`definition is Fn.Any`

`true` for a function: one of a [definer](/reference/fn/view), of
[`Fn.parse`](/reference/fn/parse), of a contract or of a standard. TypeScript then reads
`definition` as the function the record holds, or as `Fn.Any`.

## Parameters

### definition

- **Type:** `unknown`

What a key holds, or any value.

## Behavior

- **A name that several functions share is no function.** `Fn.is(Erc721.safeTransferFrom)` is
  `false`. Each of its functions is one:
  `Fn.is(Erc721["safeTransferFrom(address,address,uint256)"])` is `true`.
- **Data is no function.** `Fn.is(Erc20.transfer(to, 1n))` is `false`.
- **It reads the mark a definer puts on a function**, not `typeof`: to JS, a function, an
  event class and an error class are all functions.
- **Nothing throws.** Any value is taken, `undefined` included: a key the record does not have.
- **A contract declared `as const` needs none of it.** Its types say what each key holds.
