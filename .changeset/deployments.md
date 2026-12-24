---
"@ethect/core": minor
---

`Deploy`: a contract to deploy, as a function of its constructor's arguments.

```ts
const deployVault = Deploy.fromJson(abi, bytecode); // or Deploy.parse(signatures, bytecode)
const at = yield* deployVault(token, 100n).pipe(Tx.send, Effect.flatMap(Deploy.deployed));

// at an address known before, the same on every chain
const deployment = deployVault(token, 100n).pipe(Deploy.deterministic(salt));
yield* Deploy.address(deployment); // no request
yield* Tx.send([deployment, Vault(at).deposit(5n)], { batch: "atomic" });
```

- The arguments are typed by the constructor, and a constructor that reverts fails with the errors of the contract, before anything is signed.
- `Deploy.deterministic` goes through the CREATE2 factory of EIP-7997. The factory hides why a constructor reverted: the node is asked, and the `reason` is the error of the contract, or `Deploy.AlreadyDeployed` with the address.
- `Deploy.find` gives the address when the contract is there, and `Deploy.NotDeployed` when it is not, or on a chain without the factory.
- `Tx.value` gives ether to the deployment of a payable constructor.

Breaking changes:

- A deployment, a call without `to`, goes in no batch of a wallet. Before, `Tx.send([approve, { data }])` put it in `wallet_sendCalls`. Now it is a signature of its own, and with `batch: "atomic"` it fails with `Tx.Unsupported`, reason `"creation"`, before the wallet is asked.
- `Tx.Unsupported` has one more `reason`, `"creation"`. A `switch` over all of them needs a case for it. `TestSigner` gives it for a deployment among calls run as one, where it gave `"atomic"`.
- `Tx.value` gives back the type it was given. A program that wrote its type arguments, `Tx.value(wei)<A, E, F>`, leaves them out.
