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

The message of a value that is refused gives its place in words, where a number counted from 0 read as an amount:

```text
Cannot encode uint256, value 1 of (address,uint256): -1 does not fit in uint256       before
Cannot encode uint256, the second of (address,uint256): -1 does not fit in uint256    after
```

So does the message of the params of a JSON-RPC method, which also says how many it takes:

```text
Invalid params for eth_getBlockByNumber: Missing key at [1]                                 before
Invalid params for eth_getBlockByNumber: it takes 2 parameters, the second is missing     after
```

In an editor, the list after `Tx.`, `Call.`, `Transport.`, `Signer.` or `Connection.` says what each name is: `Option: …`, `Layer: …`, `Error: …`, `Service: …`, or what it does.

**Breaking.** A test that compares one of these messages compares the tag instead, or the new words.
