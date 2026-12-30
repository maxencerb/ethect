---
"@ethect/core": patch
---

`Ens.address` with a `coinType` reads the address of a name on Bitcoin, Solana or any other chain that is no EVM chain. It gives the bytes the name holds ([ENSIP-9](https://docs.ens.domains/ensip/9)). See [`Ens.address`](https://ethect.dev/reference/ens/address/#the-address-on-bitcoin-solana-and-others).

```ts
const script = yield* Ens.address("alice.eth", { coinType: 0n }); // Option<Hex>
```

**Breaking:** `Ens.Ens` has a seventh member. A service you wrote needs `addressBytes: () => Effect.succeedNone`.
