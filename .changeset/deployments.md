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

- The arguments are typed by the constructor, and a constructor that reverts fails with the errors of the contract. With a local key, that is before anything is signed. A wallet may sign it all the same.
- `Deploy.deterministic` goes through the CREATE2 factory of EIP-7997. The factory hides why a constructor reverted: the node is asked, with a state override, and the `reason` is the error of the contract, or `Deploy.AlreadyDeployed` with the address.
- `Deploy.find` gives the address when the contract is there, and `Deploy.NotDeployed` when it is not, or on a chain without the factory.
- `Tx.value` gives ether to the deployment of a payable constructor.
- `Signer.Capabilities` has an optional `creates: false`, for a signer that deploys nothing: `Tx.plan` then refuses a list with a deployment, `"creation"`, before any of it goes out.

Breaking changes:

- A deployment, a call without `to`, goes in no batch of a wallet. Before, `Tx.send([approve, { data }])` put it in `wallet_sendCalls`. Now it is a signature of its own, and with `batch: "atomic"` it fails with `Tx.Unsupported`, reason `"creation"`, before the wallet is asked.
- `Tx.send` under `batch: "auto"` sends a list one by one only when the signer does not take the calls together: `Tx.Unsupported` with the reason `"atomic"`, `"upgradeRejected"` or `"gas"`. A list a signer refuses for another reason, `"capability"`, `"signing"` or `"creation"`, now fails, and nothing goes out.
- `Tx.Unsupported` has one more `reason`, `"creation"`. A `switch` over all of them needs a case for it. `TestSigner` gives it for a deployment among calls run as one, where it gave `"atomic"`.
- `Tx.value` gives back the type it was given. A program that wrote its type arguments, `Tx.value(wei)<A, E, F>`, leaves them out.
