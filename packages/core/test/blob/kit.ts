/** What the tests of sending blobs share. */
import { Effect, Layer } from "effect";
import {
  Abi,
  Blob,
  Contract,
  Err,
  Fn,
  type Hash,
  type Hex,
  Transport,
  type Tx,
} from "../../src/index.ts";
import { Anvil, Eth } from "../../src/rpc.ts";

/** Reverts without data unless the transaction carries a blob: `BLOBHASH(0)`. */
export const NEEDS_A_BLOB = "0x5f4915600757005b5f5ffd" as Hex.Hex;

/** What {@link namesItsBlob} reverts with. */
export class Named extends Err.make("Named", { blob: Abi.bytes32 }) {}

/** The contract of {@link namesItsBlob}. */
export const Blobs = Contract.make({
  name: Fn.nonpayable()("name", { inputs: [] }),
  Named,
});

/** Reverts with `Named(BLOBHASH(0))`, whatever it is called with. */
export const namesItsBlob = (selector: Hex.Hex) =>
  `0x63${selector.slice(2)}60e01b5f525f4960045260245ffd` as Hex.Hex;

/** The blobs an anvil was sent, as the source a program reads them from. */
export const OfAnvil = Layer.effect(Blob.Source)(
  Effect.map(Transport.Transport, (transport) => ({
    blobs: ({ transaction }: { readonly transaction: Hash.Hash }) =>
      Anvil.getBlobsByTransactionHash(transaction).pipe(
        Effect.map((blobs) => blobs ?? []),
        Effect.mapError(
          ({ message }) => new Blob.Error({ reason: { _tag: "Unreachable" }, message }),
        ),
        Effect.provideService(Transport.Transport, transport),
      ),
  })),
);

/** A transaction that carries blobs, as the node has it. */
export interface Carrying {
  readonly type: string;
  readonly to: Hex.Hex;
  readonly input: Hex.Hex;
  readonly nonce: number;
  readonly maxFeePerGas: bigint;
  readonly maxFeePerBlobGas: bigint;
  readonly blobVersionedHashes: ReadonlyArray<Hash.Hash>;
}

/** The transactions that were sent, as the node has them. */
export const found = (pending: Tx.Transactions) =>
  Effect.forEach(pending.hashes, (hash) =>
    Effect.map(Eth.getTransactionByHash(hash), (sent) => sent as unknown as Carrying),
  );
