import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { Abi, Address, Delegation, Hex, Tx } from "@ethect/core";
import { Anvil, Eth } from "@ethect/core/rpc";
import { deploy, Devnet } from "@ethect/examples-devnet";
import * as Names from "./bytecode/Names.ts";
import { code } from "./simple7702.ts";

/** Where the Universal Resolver of ENS is on Ethereum. */
const RESOLVER = Address.makeUnsafe("0xeeeeeeee14d718c2b47d9923deab1335e144eeee");

/**
 * The first account of anvil, that pays, in a file `cast wallet import` wrote. Its password is
 * "test". Everyone knows its key: it is worth nothing elsewhere.
 */
export const PAYER = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
export const KEY_FILE = fileURLToPath(new URL("./payer.json", import.meta.url));

/** A name as DNS writes it: the length of each label, then the label. */
const dnsName = (name: string): Hex.Hex => {
  const labels = name.split(".").flatMap((label) => [label.length, ...Buffer.from(label)]);
  return Hex.fromBytes(Uint8Array.from([...labels, 0]));
};

/** Two names, for the accounts of anvil after the first, and the contract that pays several at once. */
const contracts = Effect.gen(function* () {
  yield* Anvil.setCode(Delegation.simple7702.address, code);
  yield* deploy(Names.creation, "0x", RESOLVER);
  const names = Abi.fromJson(Names.abi)(RESOLVER);
  const [, alice, bob] = yield* Eth.accounts();
  yield* Tx.send(names.set("alice.eth", dnsName("alice.eth"), alice!));
  yield* Tx.send(names.set("bob.eth", dnsName("bob.eth"), bob!));
});

/** A local chain with what the script finds on Ethereum. Each account has ether and 10,000 of each dollar. */
export const Chain = Devnet.layer({ contracts });
