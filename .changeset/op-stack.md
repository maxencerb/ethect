---
"@ethect/core": minor
---

`@ethect/core/op-stack`, a new entry point for Base, OP Mainnet, Unichain and the other chains of the OP Stack: deposits, withdrawals, and what a transaction costs there. An application that crosses no bridge ships none of it.

```ts
import { Signer, Transport, Tx } from "@ethect/core";
import { base, mainnet } from "@ethect/core/chains";
import { Deposit } from "@ethect/core/op-stack";

const me = yield* Signer.address;
// on Ethereum
const sent = yield* Tx.send(Deposit.ether(base, { to: me, value: 10n ** 16n }), { confirmations: 5 }).pipe(
  Transport.on(mainnet),
);
// on Base, a few minutes later
const [arrived] = yield* Deposit.wait(Deposit.of(base, sent)).pipe(Transport.on(base));
```

- `Deposit` sends ether, tokens and calls to the L2. The hash a deposit has there is computed from the receipt of Ethereum. `Deposit.wait` fails with `Deposit.Undelivered` when the bridge of the L2 did not give a token, and with `Deposit.Missing` when there is no deposit to wait for.
- `Withdrawal` brings them back. `Withdrawal.status` says where one stands, with what the next step needs or when to come back, and `Withdrawal.prove` and `Withdrawal.finalize` build the two calls for Ethereum. Anyone can prove a withdrawal, and with `{ submitter }` only the proof of one account counts. A withdrawal is plain data, to store for the days it takes.
- `Fee.estimate` gives the gas, the fee of the L1 and the fee of the operator of a call. `Fee.paid` reads them in a receipt.
- `OptimismPortal`, `GasPriceOracle` and `MintableErc20` are the contracts underneath.

Chains of the OP Stack hold the contracts this needs. `Chain.OpStack` is the type of a chain with a `sourceId` and an `opStack`, the addresses of its portal and of its bridge. `base`, `optimism` and their test networks, `worldchain`, `ink`, `soneium` and `zora` are of that type, which is still a `Chain.Chain`. `unichain` and `unichainSepolia` are new at `@ethect/core/chains`.

A `Receipt` keeps four optional fields that these chains add: `l1Fee`, `operatorFeeScalar`, `operatorFeeConstant` and `daFootprintGasScalar`.
