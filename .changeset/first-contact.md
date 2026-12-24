---
"@ethect/core": minor
---

`Abi.encodeResult` is `Abi.encode` as a `Result`, for code that is no effect: the id of a market taken while a page renders.

```ts
const id = Abi.encodeResult(MarketParams, params).pipe(
  Result.flatMap(Hex.toBytesResult),
  Result.map(Hash.keccak256),
);
```

The message of a value that is refused gives its place among the values in words, where a number counted from 0 read as an amount. A place inside a value, as in an array, stays a path: `at [1]`.

```text
Cannot encode uint256, value 1 of (address,uint256): -1 does not fit in uint256       before
Cannot encode uint256, the second of (address,uint256): -1 does not fit in uint256    after
```

A call that reverted, or that was refused after others left, is named the same way, and has no place when it was alone:

```text
The call at index 1, deposit(5, 0xf39f…) at 0x5fbd…, reverted: Paused()     before
The second call, deposit(5, 0xf39f…) at 0x5fbd…, reverted: Paused()         after

The call at index 0, deposit(5, 0xf39f…) at 0x5fbd…, reverted: Paused()     before, for one call
deposit(5, 0xf39f…) at 0x5fbd… reverted: Paused()                           after
```

A simulation that reverts and was given no account says so: ``(simulated from the zero address: give `from`)``. An address that is no `Address.Address` is refused with ``Expected an address made by `Address.make` or `Address.makeUnsafe` ``, where the words asked for lowercase hex.

The message of the params of a JSON-RPC method says their places too, and how many it takes:

```text
Invalid params for eth_getBlockByNumber: Missing key at [1]                                 before
Invalid params for eth_getBlockByNumber: it takes 2 parameters, the second is missing     after
```

In an editor, the list after `Tx.`, `Call.`, `Transport.`, `Signer.` or `Connection.` says what each name is: `Option: …`, `Layer: …`, `Transport: …`, `Wrap: …`, `Error: …`, `Service: …`, `Schema: …`, `List: …`, `Reference: …`, or what it does.

A receipt has a name, and an editor shows it by that name. `Tx.Receipt` is the type, beside `Tx.send`:

```ts
const receipt = yield* Tx.send(token.transfer(to, amount));
// Tx.Receipt, where all its fields were spelled out

const blockOf = (receipt: Tx.Receipt) => receipt.blockNumber;
```

`Log`, `Block`, `Header` and each type of `Transaction` of `@ethect/core/rpc` have theirs too. The error of a program that lacks a layer is a few lines, and its last one names the layer.

**Breaking.** A test that compares one of these messages compares the tag instead, or the new words.
