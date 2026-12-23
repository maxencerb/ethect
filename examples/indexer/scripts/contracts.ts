/**
 * Compiles the Solidity sources of `contracts/` with Foundry, and writes what deploys each of
 * them to `contracts/bytecode.ts`. That file is checked in: nobody needs to compile to run the
 * example.
 *
 *   node scripts/contracts.ts
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const folder = join(import.meta.dirname, "../contracts");

export const target = join(folder, "bytecode.ts");

/** The text of `contracts/bytecode.ts`, from the sources as they are now. */
export const compile = (): string => {
  execFileSync("forge", ["build", "--root", folder], {
    stdio: ["ignore", "ignore", "inherit"],
  });
  const constants = readdirSync(folder)
    .filter((file) => file.endsWith(".sol"))
    .toSorted()
    .map((file) => {
      const name = basename(file, ".sol");
      const artifact = JSON.parse(readFileSync(join(folder, "out", file, `${name}.json`), "utf8"));
      return `export const ${name}: Hex.Hex =\n  "${artifact.bytecode.object}";\n`;
    });
  return [
    "// Written by scripts/contracts.ts: change the Solidity source and run it again.\n",
    'import type { Hex } from "@ethect/core";\n\n',
    constants.join("\n"),
  ].join("");
};

if (process.argv[1] === import.meta.filename) writeFileSync(target, compile());
