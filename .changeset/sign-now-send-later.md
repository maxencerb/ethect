---
"@ethect/core": minor
---

A batch from a key can be signed now and sent later, priced before it is sent, and tested on a local chain.

```ts
import { Delegation, Signer, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";

const batch = { to: me, data: Delegation.simple7702.encode(calls) };
const delegated = Tx.delegate(Delegation.simple7702.address);

const { maxFee } = yield* Tx.estimate(batch, { from: me }).pipe(delegated);

const signed = yield* Signer.signTransaction(batch).pipe(delegated);
// keep `signed`, then send the bytes: twice is the same as once
yield* Eth.sendRawTransaction(signed.raw);
const [receipt] = yield* Tx.wait(Tx.fromSigned(signed));
```

- `Tx.fromSigned(signed)` makes a `Tx.Transactions` of what `Signer.signTransaction` gave: what `Tx.submit` gives of the same transaction from a key. When something else takes the nonce, the wait ends in a `Tx.Dropped`. `Tx.speedUp` and `Tx.cancel` take it too.
- `Tx.submit(calls, { batch })` says how calls are grouped, as `Tx.plan` and `Tx.send` do. `Tx.SubmitCallsOptions` is the type of these options.
- `Tx.estimate` holds `Tx.delegate` and `Call.stateOverride` piped around it.
- `AnvilNode.placeDelegate(Delegation.simple7702)`, in `@ethect/core/testing`, puts the contract of a batch on a local chain. Its parameter is a `Delegation.Simple7702`: the types refuse any other delegate.

The guide "Batch from a key" has new parts: what a batch costs, "Sign now, send later", and how to see that a batch did something.

**Fix: `Tx.submit(call, { fields: { authorizationList } })` to an account that gets its code in that transaction.** It failed with `Tx.NoContract` when the call was given to it and not a step. `Tx.send` was right.

**Breaking: `Tx.estimate` refuses fields that do not go together, as a send does.** Before, each of these was priced without a word, or left to the node:

- a list of `fields` that has not one set per call, and a `nonce` or an `authorizationList` given once for several calls: `Tx.Unsupported` `"signing"`
- a deployment with an authorization: `Tx.Unsupported` `"creation"`
- a `maxPriorityFeePerGas` above its `maxFeePerGas`: `Signer.Error` `"Unknown"`

**Fix: `Tx.estimate` of a call an account makes to itself, when it cannot pay.** Code of the account that lacks ether for its calls reverts in its own words, and that was given as the reason. It is measured once more with a balance that pays anything, as other calls were.

**Size:** a program that estimates and sends nothing grows by 1.1 kB gzipped, and a page with a browser wallet that estimates by 0.9 kB. It is the checks of a signer.
