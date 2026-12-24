/**
 * The entry points of ERC-4337, from the packages their authors publish: dev dependencies, whose
 * init code nothing here copies (it is GPL-3.0).
 */
import { createRequire } from "node:module";
import type { Hex } from "../../src/index.ts";
import type { EntryPoint } from "../../src/erc4337.ts";

const require = createRequire(import.meta.url);

/** The init code of a contract of theirs. That of 0.9 is a release candidate: npm has no other. */
export const initCode = (version: EntryPoint.Version, contract = "EntryPoint"): Hex.Hex =>
  (require(`entry-point-${version}/artifacts/${contract}.json`) as { bytecode: Hex.Hex }).bytecode;

export const versions = ["0.6", "0.7", "0.8", "0.9"] as const;
