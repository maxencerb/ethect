import { Effect } from "effect";
import { Abi, type Address, Hex, Tx } from "@ethect/core";
import * as Addresses from "./addresses.ts";
import * as Contracts from "./contracts.ts";
import { deploy } from "./deploy.ts";

/** A name as DNS writes it: the length of each label, then the label. */
const dnsName = (name: string): Hex.Hex => {
  const labels = name.split(".").flatMap((label) => [label.length, ...Buffer.from(label)]);
  return Hex.fromBytes(Uint8Array.from([...labels, 0]));
};

/** Puts the names of ENS on a chain, both ways: `deployNames({ "alice.eth": alice })`. */
export const deployNames = (names: Readonly<Record<string, Address.Address>>) =>
  Effect.gen(function* () {
    yield* deploy(Contracts.Names.creation, "0x", Addresses.ENS_RESOLVER);
    const { set } = Abi.fromJson(Contracts.Names.abi)(Addresses.ENS_RESOLVER);
    for (const [name, account] of Object.entries(names)) {
      yield* Tx.send(set(name, dnsName(name), account));
    }
  });
