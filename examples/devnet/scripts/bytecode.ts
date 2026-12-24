/**
 * Compiles the Solidity sources in the `contracts/` of each example, and writes their ABI and
 * bytecode as constants in `contracts/bytecode/`, one module per contract. They are checked in: run
 * it after a change of a source.
 *
 *   vpx examples/devnet/scripts/bytecode.ts
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { write } from "../../../packages/core/scripts/bytecode.ts";

const examples = fileURLToPath(new URL("../..", import.meta.url));

/** The examples with contracts of their own, this package included. */
export const projects = readdirSync(examples)
  .map((name) => join(examples, name))
  .filter((root) => existsSync(join(root, "contracts/foundry.toml")))
  .map((root) => ({
    root,
    targets: [{ sources: ".", output: "contracts/bytecode", abi: true }],
    importHex: () => 'import type { Hex } from "@ethect/core";',
  }));

if (process.argv[1] === fileURLToPath(import.meta.url)) projects.forEach(write);
