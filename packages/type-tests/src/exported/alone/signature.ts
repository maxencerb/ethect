/** Signatures alone: the module `Signature` by its own path, and never `@ethect/core`. */
import * as Signature from "@ethect/core/Signature";

type Signed = Parameters<typeof Signature.recover>[1];

const signature = `0x${"11".repeat(64)}1b` as const;

export const parsed = Signature.fromHex(signature);
export const parsedResult = Signature.fromHexResult(signature);
export const written = Signature.toHex({ r: 1n, s: 1n, yParity: 0 });

export const signer = Signature.recoverMessage("Sign in to Example", signature);
export const signerResult = Signature.recoverMessageResult({ raw: "0x68656c6c6f" }, signature);
export const signerOf = <const Given extends Signed>(digest: `0x${string}`, given: Given) =>
  Signature.recover(digest, given);
export const signerOfTyped = (data: Parameters<typeof Signature.recoverTypedData>[0]) =>
  Signature.recoverTypedData(data, signature);
export const signerOfTypedResult = (data: Parameters<typeof Signature.recoverTypedDataResult>[0]) =>
  Signature.recoverTypedDataResult(data, signature);

export const signedIn = (claim: Parameters<typeof Signature.verifyMessage>[0]) =>
  Signature.verifyMessage(claim);
export const signedTyped = (claim: Parameters<typeof Signature.verifyTypedData>[0]) =>
  Signature.verifyTypedData(claim);
export const signedDigest = <const Claim extends Parameters<typeof Signature.verify>[0]>(
  claim: Claim,
) => Signature.verify(claim);
