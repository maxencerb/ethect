/**
 * Compiles the Solidity sources of `contracts/` and writes their bytecode as constants, one
 * module per contract.
 *
 *   vpx packages/core/scripts/bytecode.ts
 *
 * - a source at the root of `contracts/` is what the library ships: its creation and runtime
 *   bytecode go to `src/internal/bytecode/`;
 * - a source under `contracts/test/` is a fixture of the tests: its bytecode goes to
 *   `test/fixtures/contracts/`, with its ABI declared `as const`.
 *
 * What it writes is checked in, so nobody needs Foundry to build the library or to run its
 * tests. `test/bytecode.test.ts` compiles again and compares, where Foundry is installed.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const contracts = join(root, "contracts");

/** Where the sources of a folder of `contracts/` are written, and whether with their ABI. */
const targets = [
  { sources: ".", output: "src/internal/bytecode", abi: false },
  { sources: "test", output: "test/fixtures/contracts", abi: true },
];

/** A module to write: its path from the package, and what it holds. */
export interface Module {
  readonly path: string;
  readonly content: string;
}

interface Artifact {
  readonly abi: ReadonlyArray<unknown>;
  readonly bytecode: { readonly object: string };
  readonly deployedBytecode: { readonly object: string };
}

/** Whether `forge` can be run here. */
export const hasForge = (): boolean => spawnSync("forge", ["--version"]).status === 0;

const names = (directory: string, extension: string): ReadonlyArray<string> =>
  existsSync(directory)
    ? readdirSync(directory)
        .filter((name) => name.endsWith(extension))
        .map((name) => name.slice(0, -extension.length))
        .toSorted()
    : [];

const module = (source: string, output: string, artifact: Artifact, withAbi: boolean): string => {
  const hex = relative(join(root, output), join(root, "src/primitives/Hex.ts"));
  const abi = `/** Its ABI, as the compiler gives it. */\nexport const abi = ${JSON.stringify(artifact.abi, null, 2)} as const;\n\n`;
  return [
    `// Written by scripts/bytecode.ts from contracts/${source}. Do not edit: change the source and run it again.\n`,
    `import type * as Hex from "${hex}";\n\n`,
    withAbi ? abi : "",
    `/** What deploys the contract: its constructor, then its code. */\nexport const creation: Hex.Hex =\n  "${artifact.bytecode.object}";\n\n`,
    `/** The code of the contract once it is deployed. */\nexport const runtime: Hex.Hex =\n  "${artifact.deployedBytecode.object}";\n`,
  ].join("");
};

/** Compiles every source and gives the modules that hold their bytecode. Throws when `forge` fails. */
export const generate = (): ReadonlyArray<Module> => {
  const build = spawnSync("forge", ["build", "--root", contracts], { encoding: "utf8" });
  if (build.status !== 0) {
    throw new Error(`forge build failed:\n${build.stdout}${build.stderr}${build.error ?? ""}`);
  }
  return targets.flatMap(({ sources, output, abi }) =>
    names(join(contracts, sources), ".sol").flatMap((source) => {
      const artifacts = join(contracts, "out", `${source}.sol`);
      return names(artifacts, ".json").flatMap((contract): Array<Module> => {
        const artifact = JSON.parse(
          readFileSync(join(artifacts, `${contract}.json`), "utf8"),
        ) as Artifact;
        // An interface or an abstract contract has no code to write.
        if (artifact.bytecode.object === "0x") return [];
        const path = join(output, `${contract}.ts`);
        const from = join(sources, `${source}.sol`);
        return [{ path, content: module(from, output, artifact, abi) }];
      });
    }),
  );
};

/** The modules checked in, as `generate` would name them: one that no source gives is stale. */
export const written = (): ReadonlyArray<string> =>
  targets.flatMap(({ output }) =>
    names(join(root, output), ".ts").map((name) => join(output, `${name}.ts`)),
  );

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const { path, content } of generate()) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
    console.log(`wrote ${path}`);
  }
}
