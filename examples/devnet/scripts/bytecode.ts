/**
 * Compiles the Solidity sources of `contracts/` and writes their ABI and bytecode as constants, one
 * module per contract, in `src/contracts/`. They are checked in: run it after a change of a source.
 *
 *   vpx examples/devnet/scripts/bytecode.ts
 */
import { fileURLToPath } from "node:url";
import { write } from "../../../packages/core/scripts/bytecode.ts";

export const project = {
  root: fileURLToPath(new URL("..", import.meta.url)),
  targets: [{ sources: ".", output: "src/contracts", abi: true }],
  importHex: () => 'import type { Hex } from "@ethect/core";',
};

if (process.argv[1] === fileURLToPath(import.meta.url)) write(project);
