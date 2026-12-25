---
"@ethect/core": minor
---

**Ready for the Glamsterdam fork, on mainnet from 26 January 2027: the gas that a signer with a key measures covers the new prices.**

Ether that moves leaves a log from then on: an ERC-20 `Transfer`, from one address.

```ts
// the ether an account received, also from a contract
yield* Ev.logs(Erc20.Transfer, { address: Ev.ether, args: { to: me }, fromBlock });
```

**What to look at in your program**

| Your program | Since the fork |
| --- | --- |
| reads `Erc20.Transfer` with no `address` | It gets ether too. For tokens only, before and after: `.filter(({ log }) => log.address !== Ev.ether)` |
| sets `gas` itself | It is used as it is, and a new slot costs five times more: the first transfer of a token to somebody no longer fits `gas: 80_000n`. Measure it again |
| takes 21,000 for any transfer of ether | To an account that is not there yet, it is 204,600. `Tx.estimate` says which |

**New**

- **[`Ev.ether`](https://ethect.dev/reference/ev/ether/)** is the address that the logs of ether come from.
- **`missedGas`**, an optional field of a [`SmartAccount` of your own](https://ethect.dev/reference/erc4337/smart-account/custom/), is the gas that an estimate leaves out: it is added to the limits.

**Repaired**

- Several calls sent from a key, and `Tx.simulate` with `eth_simulateV1`, had too little gas for a slot that is filled and emptied again. On a chain that runs the fork they are simulated again with their limits, and one that falls short is doubled. Most calls need one more `eth_simulateV1`. On a block of 200,000,000 gas a call takes 12 more at most, and each call after it two. When the node refuses one of them, the send or the simulation fails with what it says, before anything is signed.
- A transaction in which an account of a key takes the code of a contract (`Tx.delegate`, `Delegation.set`, a first batch) is measured with what that code costs since the fork. So is one behind a revoke that is not mined yet, also with an authorization of the account that you signed and gave in `fields`. An authorization that somebody else could use up no longer stands in for the one that is not signed yet.
- The same transaction, with much data, was refused with "it left them out" by any node.
- A `verificationGasLimit` for the account of a passkey has room for the check of the passkey on top of the estimate: since the fork, its deployment alone takes more than the least there was.
- A gas limit stopped at 2^24, which the fork no longer asks: a call that needed almost that much had no margin left.
- `Tx.wait` said that a batch had succeeded when the account ran none of it. The gas of such a transaction is another one since the fork.
- `Tx.preview` counted ether twice on a node that gives its own log of a transfer beside that of the chain, as anvil does.
- `Tx.Reverted` had no `outOfGas` for a transaction with a limit above 2^24: it burns 2^24, and the rest comes back.
- `AnvilNode.placeSafe` succeeded without the contracts on an anvil that runs the fork, whose blocks are too small for them. It fails, and says with which `--gas-limit` to start it.
- `Eth.getBlockAccessList` failed with a `CodecError` on geth, whose fields have other names.
