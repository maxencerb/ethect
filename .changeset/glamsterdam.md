---
"@ethect/core": minor
---

Ready for the Glamsterdam fork, on mainnet from 26 January 2027.

Ether that moves leaves a log from then on: an ERC-20 `Transfer`, from one address. That address is `Ev.ether`.

```ts
// the ether an account received, also from a contract
yield* Ev.logs(Erc20.Transfer, { address: Ev.ether, args: { to: me }, fromBlock });
```

A read of `Erc20.Transfer` with no `address` gets these logs too, once the fork is there. To keep tokens only, before and after:

```ts
const transfers = yield* Ev.logs(Erc20.Transfer, { args: { to: me }, fromBlock });
const tokens = transfers.filter(({ log }) => log.address !== Ev.ether);
```

- Several calls sent with a local key, and `Tx.simulate` with `eth_simulateV1`, give each call enough gas for the slots it adds and clears again. The fork makes a new slot five times dearer, and half as much again as what a call used was no longer enough. On a chain that runs the fork, this is one more `eth_simulateV1`.
- `Eth.getBlockAccessList` reads what geth answers. Its fields have other names there, and the call failed with a `CodecError`.
