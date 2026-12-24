import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { Delegation } from "@ethect/core";
import { Anvil } from "@ethect/core/rpc";
import { TestSigner } from "@ethect/core/testing";
import { deployNames, Devnet } from "@ethect/examples-devnet";
import { code } from "./simple7702.ts";

/**
 * The first account of anvil, that pays, in a file `cast wallet import` wrote. Its password is
 * "test". Everyone knows its key: it is worth nothing elsewhere.
 */
export const PAYER = TestSigner.accounts[0];
export const KEY_FILE = fileURLToPath(new URL("./payer.json", import.meta.url));

/** Two names, for the accounts of anvil after the first, and the contract that pays several at once. */
const contracts = Effect.gen(function* () {
  yield* Anvil.setCode(Delegation.simple7702.address, code);
  const [, alice, bob] = TestSigner.accounts;
  yield* deployNames({ "alice.eth": alice, "bob.eth": bob });
});

/** A local chain with what the script finds on Ethereum. Each account has ether and 10,000 of each dollar. */
export const Chain = Devnet.layer({ contracts });
