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
  expiresIn: "30 minutes",
});
const { deadline, v, r, s } = yield* Permit.sign(permit);
yield* Tx.send(Pool(AAVE).supplyWithPermit(USDC, amount, owner, 0, deadline, v, r, s));
```

- `Permit.prepare` reads the nonce, and finds the domain the token checks signatures with: the one it publishes (ERC-5267), or its name with the version, and the salt, that gives its `DOMAIN_SEPARATOR`. It is one `eth_call`, with an `eth_getCode` of the owner beside it.
- A token without the permit of ERC-2612 fails with `PermitUnsupported` before the user is asked: `reason` says whether it has none (USDT), has one of its own (DAI on mainnet), or does not say its domain (UNI, which takes a `domain` you give). An owner that is a contract fails with it too: a permit is signed by a key.
- What a token says of itself is not believed: a domain it publishes that names another contract, or another chain, is not signed for.
- `Permit.sign` asks the token, with an `eth_call`, whether it takes what the user signed. A token that refuses it fails with `PermitUnsupported`, reason `"signature"`, before anything is sent: USDC does for an account whose code (EIP-7702) accepts no signature. A node that does not answer refuses nothing.
- `expiresIn` counts on the clock of the chain, read in the same `eth_call`. A `deadline`, in seconds, can be given in its place: one that is past, or in milliseconds, fails with `PermitDeadlineError` before the user is asked.
- The deadline is for the signature. The allowance stays until it is spent or revoked.
- `Permit.call(signed)` is the call that gives the allowance, for whoever pays for it. `Permit.typedData(permit)` is what is signed, for a signer that is elsewhere.
- `Erc2612` is the contract: `nonces`, `DOMAIN_SEPARATOR`, `permit`, and `eip712Domain` of ERC-5267. `Contract.extend(Erc20, Erc2612)` is a token with a permit.

`TypedData.make` declares a struct of EIP-712 typed data once. The compiler checks each message, and the struct is a type of `Abi`: what the user signed is what the contract is given. A struct that has no field, a field whose name is not one of Solidity's, and two structs under one name with other fields are not signed.

```ts
const Order = TypedData.make("Order", { maker: Abi.address, amount: Abi.uint256 });

const signature = yield* Signer.signTypedData(Order({ domain, message: order }));
const encoded = yield* Abi.encode([Order, Abi.bytes], [order, signature]);
```

`TypedData.TypedData` is the type of what a struct writes, the same as `Signer.TypedData`.

Nothing breaks: `Signer.signTypedData` takes the data it took before. The guide "Approve with a signature" has a whole program for a token with a permit, and one for the others, with Permit2.
