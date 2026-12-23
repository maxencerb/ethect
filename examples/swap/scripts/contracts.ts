/**
 * Compiles `contracts/` and writes what the local chain deploys to `dev/contracts.ts`.
 *
 *   vpx scripts/contracts.ts
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const deployed = {
  Tokens: ["Token", "Tether", "TaxedToken", "Weth"],
  Permit2: ["Permit2"],
  Exchange: ["Pool", "Pools", "Quoter", "UniversalRouter"],
};

const contracts = new URL("../contracts/", import.meta.url);
execFileSync("forge", ["build", "--force", "--root", contracts.pathname], { stdio: "inherit" });

const constants = Object.entries(deployed).flatMap(([file, names]) =>
  names.map((name) => {
    const { abi, bytecode } = JSON.parse(
      readFileSync(new URL(`out/${file}.sol/${name}.json`, contracts), "utf8"),
    );
    return `export const ${name} = {\n  abi: ${JSON.stringify(abi)},\n  bytecode: "${bytecode.object}",\n} as const;\n`;
  }),
);

writeFileSync(
  new URL("../dev/contracts.ts", import.meta.url),
  `// Written by scripts/contracts.ts from contracts/. Do not edit.\n\n${constants.join("\n")}`,
);
