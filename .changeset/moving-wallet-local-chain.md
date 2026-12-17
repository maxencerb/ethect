---
"@ethect/core": minor
---

**A wallet its user moves is read, planned and sent on the chain it is on now, and every anvil keeps its own answers: a test that starts its own node reads its own contracts with nothing beside its transport.**

```ts
import { Effect, Layer } from "effect";
import { Address, Chain, Eip1193, Erc20, Signer, Transport, Tx } from "@ethect/core";
import { anvil } from "@ethect/core/chains";

declare const provider: Eip1193.Provider;

const TO = Address.makeUnsafe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");

// the wallet, on whatever chain its user chose: they can move it between two clicks
const Wallet = Layer.merge(Eip1193.layer(provider), Signer.wallet(provider));

// each click plans and sends on the chain the wallet is on at that click
export const tip = Tx.send({ to: TO, value: 10n ** 15n }).pipe(Effect.provide(Wallet));

// a test that starts its own anvil: every anvil is chain 31337, and what one answered is
// never given for another
export const symbolOn = (url: string, token: Address.Address) =>
  Erc20(token)
    .symbol()
    .pipe(Effect.provide(Transport.layer(anvil.pipe(Transport.http(url)))));

// to share by chain anyway, as to try a page that hydrates against anvil
export const shared = Chain.make({ ...anvil, local: false });
```

- `Transport.chainId` through a wallet given for no chain (`Eip1193.layer`, `Eip1193.bare`) asks `eth_chainId` each time: not every wallet says it moved. Those who ask at once share one request. A transport given for a chain never asks: its chain is its id.
- The reader that batches, through such a wallet, asks whether the chain is ArbOS at each group that needs it (a `Call.blockNumber` beside other reads). Through any other transport the answer is kept, as before.
- `Chain.Fields` has `local?: boolean`, and `Chain.make` takes it: a chain whose id names no one chain, a node for development started again from nothing under the same id. `anvil` from `@ethect/core/chains` is local. A Hardhat node is too, as `Chain.make({ ...anvil, name: "Hardhat" })`.
- On a local chain, each transport keeps its own answers, as under `Call.caching({ shared: false })`. No store is asked or written, `Call.dehydrate` and `Call.recorded` send nothing of it, and `Call.hydrate` gives it nothing: a key holds the chain id, and that id names every node started under it.
- A `Call.all` given to a `Call.all`, which the types refuse, dies before anything is asked.

What changes in a program, with no compile error:

- A wallet given for no chain that its user moves, and that says nothing of it. Before: the first answer of `eth_chainId` was kept, so a plan, a send and ENS were for the chain the wallet had left. After: for the chain it is on. A plan or a send asks `eth_chainId` once more after the first: two `Tx.submit` through the wallet are 8 requests, from 7. A read asks nothing more.
- The reader that batches, through such a wallet moved from Arbitrum: before, a `Call.blockNumber` beside other reads was still read through ArbSys on the next chain, and failed. After: the next group asks again.
- A test suite that starts an anvil per test. Before: every anvil of a process shared one memory by chain 31337, so a contract deployed again at the same address read the first one's `symbol`, unless the test said `Call.caching({ shared: false })`. After: each transport keeps its own answers, and that line can go. A test over a fork still needs it: a fork keeps the id of the chain it forks, and is not local.
- A store, `Call.dehydrate`, `Call.recorded` and `Call.hydrate` against anvil. Before: anvil's answers were stored, sent and taken by chain 31337. After: none of them. `Chain.make({ ...anvil, local: false })` gives the old way.
- A `Call.all` given to a `Call.all`, silenced with a cast. Before: it sent an `eth_call` with no `to`, then died. After: it dies before any request, with a `TypeError` as its defect.

New: the field `local` of `Chain.Fields`. No new export.

Size, rolldown, minified, beside the version before: a program that reads grows 22 to 36 bytes, 14 with `Call.direct` (`erc20-read`, 212,607 bytes from 212,574; `get-balance`, 204.8 kB from 204.7). A send without a reader grows 37 to 52 bytes (`send-tx` on `Transport.bare`, 276.7 kB): `Transport.chainId` asks whether its transport is a wallet given for no chain. `abi`, a program that signs and a program without a reader that sends nothing are unchanged.
