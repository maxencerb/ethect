/**
 * The entry points of ERC-4337, and the contracts beside them, from packages of others: dev
 * dependencies, whose code nothing here copies (it is GPL-3.0).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { Effect } from "effect";
import { EntryPoint } from "../../src/erc4337.ts";
import { Address, Hex } from "../../src/index.ts";
import { Anvil } from "../../src/rpc.ts";
import { TestBundler } from "../../src/testing.ts";

const require = createRequire(import.meta.url);

/**
 * The init code of a contract of theirs. Those of 0.9 are of a release candidate, since npm has no
 * other: the entry point itself is another one, which `place` puts.
 */
export const initCode = (version: EntryPoint.Version, contract = "EntryPoint"): Hex.Hex =>
  (require(`entry-point-${version}/artifacts/${contract}.json`) as { bytecode: Hex.Hex }).bytecode;

export const versions = ["0.6", "0.7", "0.8", "0.9"] as const;

/** What deploys the accounts for the entry point 0.9, whose code has this address in it. */
const SENDER_CREATOR = Address.makeUnsafe("0x0A630a99Df908A81115A3022927Be82f9299987e");

/** Puts the code that a contract has on every chain at its address. */
const publish = (address: Address.Address) =>
  Anvil.setCode(
    address,
    Hex.fromBytes(
      readFileSync(require.resolve(`hardhat-predeploy/bin/${Address.checksum(address)}.bytecode`)),
    ),
  );

/** Puts an entry point where every chain has it, with the code it has there. */
export const place = Effect.fnUntraced(function* (version: EntryPoint.Version) {
  if (version !== "0.9") return yield* TestBundler.deployEntryPoint(version, initCode(version));
  // npm does not have its init code
  yield* publish(EntryPoint.v09.address);
  yield* publish(SENDER_CREATOR);
  return EntryPoint.v09;
});
