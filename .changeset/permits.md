---
"@ethect/core": minor
---

Approve with a signature. `Permit` asks a token what it wants signed, asks the user, and gives the parts of the signature a contract takes: one transaction in place of two.

```ts
const permit = yield* Permit.prepare({
  token: USDC,
  owner,
  spender: AAVE,
  value: amount,
  deadline: (yield* Call.timestamp) + 1800n,
});
const { deadline, v, r, s } = yield* Permit.sign(permit);
yield* Tx.send(Pool(AAVE).supplyWithPermit(USDC, amount, owner, 0, deadline, v, r, s));
```

- `Permit.prepare` reads the nonce, and finds the domain the token checks signatures with: the one it publishes (ERC-5267), or its name with the version that gives its `DOMAIN_SEPARATOR`. It is one `eth_call`, with an `eth_getCode` of the owner beside it.
- A token without the permit of ERC-2612 fails with `PermitUnsupported` before the user is asked: `reason` says whether it has none (USDT), has one of its own (DAI on mainnet), or does not say its domain (UNI, which takes a `domain` you give). An owner that is a contract fails with it too: a token checks the signature of a key.
- `Permit.call(signed)` is the call that gives the allowance, for whoever pays for it. `Permit.typedData(permit)` is what is signed, for a signer that is elsewhere.
- `Erc2612` is the contract: `nonces`, `DOMAIN_SEPARATOR`, `permit`, and `eip712Domain` of ERC-5267. `Contract.extend(Erc20, Erc2612)` is a token with a permit.

`TypedData.make` declares a struct of EIP-712 typed data once. The compiler checks each message, and the struct is a type of `Abi`: what the user signed is what the contract is given.

```ts
const Order = TypedData.make("Order", { maker: Abi.address, amount: Abi.uint256 });

const signature = yield* Signer.signTypedData(Order({ domain, message: order }));
const encoded = yield* Abi.encode([Order, Abi.bytes], [order, signature]);
```

Nothing breaks: `Signer.signTypedData` takes the data it took before. The guide "Approve with a signature" has a whole program for a token with a permit, and one for the others, with Permit2.
