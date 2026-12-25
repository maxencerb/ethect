/** Signers. An address and the connection of a wallet are of modules this file does not import. */
import { Signer, SignOnly } from "@ethect/core";
import { key, provider } from "./given.js";

export const local = Signer.privateKey(key);
export const wallet = Signer.wallet(provider);
export const both = Signer.all([Signer.privateKey(key), Signer.wallet(provider)]);
export const connected = Signer.connected();
export const account = Signer.address;
export const accounts = Signer.accounts;
export const signed = Signer.signMessage("hello");
export const { signMessage, signTypedData } = Signer;
export const capabilities = Signer.capabilities();
// the signers that only sign
export const localAlone = SignOnly.privateKey(key);
export const walletAlone = SignOnly.wallet(provider, { onWrongChain: "fail" });
export const connectedAlone = SignOnly.connected();
// a signer passed on under a name of your own, with its options and all
export const follows = Signer.connected;
export const followsAlone = SignOnly.connected;
export const pagesAlone = SignOnly.page;
export const ofDigests = Signer.fromSign;
export const ofDigestsAlone = SignOnly.fromSign;
export const kmsOf = (digests: Parameters<typeof SignOnly.fromSign>[0]) =>
  SignOnly.fromSign(digests);
