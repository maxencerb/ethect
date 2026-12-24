---
"@ethect/core": minor
---

A private key can post data to Ethereum in blobs (EIP-4844), as rollups do. `Blob` writes the data, proves it, and reads it back from a beacon node.

```ts
import { Blob, Tx } from "@ethect/core";

const sidecar = yield* Blob.sidecar(Blob.fromBytes(data));
const receipt = yield* Tx.send({ to: inbox }, { fields: { sidecar } });

// for 18 days, from a beacon node
const blobs = yield* Blob.ofTransaction(receipt.transactionHash);
const same = yield* Blob.toBytes(blobs);
```

ethect ships no KZG library, which is what computes the proofs. `Blob.kzg` takes the one you install, `c-kzg` or `micro-eth-signer`. The guide "Send blobs" shows both.

- `Blob`, a new module: `fromBytes`, `toBytes`, `sidecar`, `versionedHash`, `kzg`, `ofTransaction`, `beacon`, `checked`, `attach`, `detach`, and its error `Blob.Error`.
- `Tx.Fields` has `sidecar`, `blobVersionedHashes` and `maxFeePerBlobGas`. The fee is twice the current one when it is left out. A wallet and a `TestSigner` refuse blobs with `Tx.Unsupported`, before anything is asked.
- `Tx.estimate` with a `sidecar` counts the gas of the blobs in `fee` and in `maxFee`, and gives `fields` that send them.
- A deployment beside blobs fails with `Tx.Unsupported` and the reason `"creation"`: a transaction of that type creates no contract.
- The proofs are the 128 cell proofs of EIP-7594, the form Ethereum takes since the Osaka fork of December 2025. The older form is not written.
- A transaction that waits behind one of the other kind, with blobs and without, is sent again for up to two minutes. Nodes refuse to hold both for one account. So is one that arrives before the transaction below it, as with `Signer.Nonces.pipelined`.
- `Blob.checked` wraps a source of blobs: each blob is compared with its name on chain. Without it, the beacon node is trusted for what is in them.
- `Tx.wait` runs a reverted transaction again with the names of its blobs, to find why it reverted.

**Breaking: a `Signer.Sender` of your own may be given blobs.** Refuse `fields.sidecar` when you do not send it, with `Tx.Unsupported` and the reason `"signing"`. A sender that ignores it sends the transaction without its data.

**Breaking: what is of one transaction is refused when it is given once for several.** `nonce`, `authorizationList` and `sidecar` in one set of `fields`, for calls that take several transactions, fail with `Tx.Unsupported` and the reason `"signing"` before anything goes out. A nonce given once for two calls used to sign both at that nonce. Calls that go as one transaction take them once, as before.

```diff
- Tx.send([approve, deposit], { fields: { nonce } });
+ Tx.send([approve, deposit], { fields: [{ nonce }, { nonce: nonce + 1 }] });
```

**Breaking: a list of `fields` has one set for each call.** One of another length fails with `Tx.Unsupported` and the reason `"signing"`, also for no call at all. Give `{}` for a call with nothing to set. No call with a `sidecar` fails too, since no transaction would carry the blobs.

**Size:** a program that sends no blob grows by 0.5 kB gzipped. One that does grows by 2.1 kB more, and by its KZG library.
