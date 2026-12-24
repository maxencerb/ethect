---
"@ethect/core": minor
---

pr: #104

`TypedData.make` declares a struct of typed data once: the compiler checks each message, and the struct is a type of `Abi`. See [Typed data](https://ethect.dev/reference/signer/typed-data/).

```ts
const Order = TypedData.make("Order", { maker: Abi.address, amount: Abi.uint256 });
const signature = yield* Signer.signTypedData(Order({ domain, message: order }));
```
