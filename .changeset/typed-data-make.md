---
"@ethect/core": minor
---

`TypedData.make` declares a struct of EIP-712 typed data once. The compiler checks each message, and the struct is a type of `Abi`: what the user signed is what the contract is given.

```ts
const Order = TypedData.make("Order", { maker: Abi.address, amount: Abi.uint256 });

const signature = yield* Signer.signTypedData(Order({ domain, message: order }));
const encoded = yield* Abi.encode([Order, Abi.bytes], [order, signature]);
```

- A struct can be a field of another, alone or in a list: `Abi.array(Item)`.
- A struct that has no field, a field whose name is not one of Solidity's, and two structs under one name with other fields are not signed. `Signer.signTypedData` fails before the user is asked, and says which.
- `TypedData.TypedData` is the type of what a struct writes, the same as `Signer.TypedData`.

`Signature.fromHex` ships no curve any more: a program that only reads a signature is 15 kB, where it was 55 kB.

Nothing breaks: `Signer.signTypedData` takes the data it took before.
