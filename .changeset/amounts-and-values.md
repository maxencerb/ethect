---
"@ethect/core": minor
---

`Amount`: what a person types, as the units a contract holds, and back.

```ts
const amount = yield* Amount.parse("1.5", decimals); // 1500000n at 6 decimals
yield* Erc20(USDC).transfer(to, amount).pipe(Tx.send);
Amount.format(balance, decimals, { digits: 2 }); // "1.23": cut, never rounded
yield* Tx.send({ to, value: Amount.ether / 100n });
```

- `Amount.parse` fails with an `Amount.Error` on text that is no amount of the token: nothing, `1,5`, a minus sign, a digit too many. Decimals that are no whole number from 0 to 255, such as `NaN`, fail as well. Its `message` can go beside the field and in a log: a text of more than 24 characters, which can be a private key in the wrong field, is not quoted. Its `value` is the whole text, so do not log that one. `Amount.parseResult` is the same outside an `Effect`.
- `Amount.ether` and `Amount.gwei` are amounts, as `1 ether` and `1 gwei` in Solidity. `Amount.maxUint256` is `type(uint256).max`.

The values around a call:

- `Fn.decodeCall([Erc20.transfer, Erc20.approve], calldata)` says which function calldata calls, with its arguments typed by the name.
- `Abi.encodePacked([Abi.address, Abi.uint256], [account, 1n])` gives the bytes of `abi.encodePacked`. What Solidity does not pack fails.
- `Address.fromCreate({ from, nonce })` and `Address.fromCreate2({ from, salt, initCodeHash })` give the address of a contract before it exists.
- `Hex.slice`, `Hex.padStart`, `Hex.padEnd`, `Hex.trimStart` and `Hex.trimEnd` count in bytes. `Hex.toUtf8` reads the text of some bytes, and `Hash.keccak256Hex` hashes the bytes of a hex string.
- `Signature.toCompact` and `Signature.fromCompact` write and read the 64 bytes of EIP-2098. `Signature.hashMessage` and `Signature.hashTypedData` give the digest a signer signs.

No breaking change.
