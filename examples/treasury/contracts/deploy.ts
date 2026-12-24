import { Effect } from "effect";
import { Abi, Address, type Hex, Tx } from "@ethect/core";
import { Eth } from "@ethect/core/rpc";
import { deploy } from "@ethect/examples-devnet";
import * as Names from "./bytecode/Names.ts";

/** Where the Universal Resolver of ENS is on Ethereum. */
const RESOLVER = Address.makeUnsafe("0xeeeeeeee14d718c2b47d9923deab1335e144eeee");

/** A name as DNS writes it: the length of each label, then the label. */
const dnsName = (name: string): Hex.Hex => {
  const labels = name.split(".").flatMap((label) => [label.length, ...Buffer.from(label)]);
  return `0x${Buffer.from([...labels, 0]).toString("hex")}`;
};

/** The owners of the Safe, then people to pay: each has the account of anvil at its place. */
export const people = ["olivia.eth", "omar.eth", "oscar.eth", "ada.eth", "grace.eth"];

/** The names of ENS, on the local chain. The wallets of the devnet have the accounts 0 to 3. */
export const names = Effect.gen(function* () {
  const accounts = yield* Eth.accounts();
  yield* deploy(Names.creation, "0x", RESOLVER);
  const contract = Abi.fromJson(Names.abi)(RESOLVER);
  for (const [index, name] of people.entries()) {
    yield* Tx.send(contract.set(name, dnsName(name), accounts[4 + index]!));
  }
});
