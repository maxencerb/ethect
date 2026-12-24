/** Blobs alone: `Blob` by its own path, and never `@ethect/core`. */
import * as Blob from "@ethect/core/Blob";

export const blobs = Blob.fromBytes(new Uint8Array(10));
export const bytes = Blob.toBytes(blobs);
export const bytesResult = Blob.toBytesResult(blobs);
export const sidecar = Blob.sidecar(blobs);
export const named = Blob.versionedHash(new Uint8Array(48));
export const sizes = [Blob.gasPerBlob, Blob.maxPerTransaction];

export const Kzg = <E, R>(load: Parameters<typeof Blob.kzg<E, R>>[0]) => Blob.kzg(load);
export const Beacon = Blob.beacon("https://beacon.example");
export const read = (hash: Parameters<typeof Blob.ofTransaction>[0]) => Blob.ofTransaction(hash);

export const apart = (raw: Parameters<typeof Blob.detach>[0]) => [
  Blob.detach(raw),
  Blob.detachResult(raw),
];
export const together = <const Beside extends Blob.Sidecar>(
  raw: Parameters<typeof Blob.attach>[0],
  sidecar: Beside,
) => [Blob.attach(raw, sidecar), Blob.attachResult(raw, sidecar)];

export class Lost {
  readonly error = new Blob.Error({ reason: { _tag: "NotFound" }, message: "no blob" });
}
