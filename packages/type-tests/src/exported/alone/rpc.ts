/** A program of JSON-RPC calls alone: it imports `@ethect/core/rpc`, and never `@ethect/core`. */
import { Eth, Proof } from "@ethect/core/rpc";
import { Effect } from "effect";

type Address = Parameters<typeof Eth.getBalance>[0];

// the effect of a call needs a transport, and a subscription the subscriptions of one
export const head = Eth.blockNumber();
export const heads = Eth.subscribe.newHeads();

// functions of one's own, over an address and over any number of them
export const balanceOf = (address: Address) => Eth.getBalance(address, "latest");
export const balancesOf = <const Addresses extends ReadonlyArray<Address>>(addresses: Addresses) =>
  Effect.all(addresses.map((address) => Eth.getBalance(address, "latest")));

// a proof that is asked for and checked, and what does not hold in one
export const provenAt = (address: Address, block: bigint, stateRoot: Proof.Proof["storageHash"]) =>
  Effect.flatMap(Eth.getProof(address, [], block), (proof) => Proof.verify(proof, stateRoot));
export const proofOf = Eth.getProof;
export const whyNot = (error: Proof.Invalid) => [error.part, error.key, error.message] as const;
