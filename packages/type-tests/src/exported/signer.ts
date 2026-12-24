/** Signers. An address and the connection of a wallet are of modules this file does not import. */
import { Signer, Signing } from "@ethect/core";
import { key, provider } from "./given.js";

export const local = Signer.privateKey(key);
export const wallet = Signer.wallet(provider);
export const both = Signer.all(Signer.privateKey(key), Signer.wallet(provider));
export const connected = Signer.connected();
export const account = Signer.address;
export const accounts = Signer.accounts;
export const signed = Signer.signMessage("hello");
export const capabilities = Signer.capabilities();
// the signers that only sign
export const localAlone = Signing.privateKey(key);
export const walletAlone = Signing.wallet(provider, { onWrongChain: "fail" });
export const connectedAlone = Signing.connected();
// a signer passed on under a name of your own, with its options and all
export const follows = Signer.connected;
export const followsAlone = Signing.connected;
export const ofDigests = Signer.fromSign;
export const ofDigestsAlone = Signing.fromSign;
export const kmsOf = (digests: Parameters<typeof Signing.fromSign>[0]) => Signing.fromSign(digests);
