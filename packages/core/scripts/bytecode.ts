/**
 * Compiles the Solidity sources of `contracts/` and writes their bytecode as constants, one
 * module per contract.
 *
 *   vpx packages/core/scripts/bytecode.ts
 *
 * - a source at the root of `contracts/` is what the library ships: the half of its bytecode that
 *   the library reads goes to `src/internal/bytecode/`;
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

/** What deploys a contract, or its code once it is deployed. */
type Half = "creation" | "runtime";

/** A package with a `contracts/` folder, and where its bytecode goes. */
export interface Project {
  /** The folder of the package. */
  readonly root: string;
  /** Where the sources of a folder of `contracts/` are written, and whether with their ABI. */
  readonly targets: ReadonlyArray<{
    readonly sources: string;
    readonly output: string;
    readonly abi: boolean;
    /** The contracts of these sources that nothing reads by themselves. */
    readonly unread?: ReadonlyArray<string>;
    /** The one half of a contract that is read, where nothing reads the other. Default both. */
    readonly half?: (contract: string) => Half;
  }>;
  /** The line of a module that imports `Hex`, for a module of the folder `output`. */
  readonly importHex: (output: string) => string;
}

const root = fileURLToPath(new URL("..", import.meta.url));

/** This package. */
const core: Project = {
  root,
  targets: [
    {
      sources: ".",
      output: "src/internal/bytecode",
      abi: false,
      // `ValidateSigOffchain`, of the same source, holds its code
      unread: ["UniversalSigValidator"],
      // it runs as it is deployed. The others are placed as they are, by an override or on anvil
      half: (contract) => (contract === "ValidateSigOffchain" ? "creation" : "runtime"),
    },
    { sources: "test", output: "test/fixtures/contracts", abi: true },
  ],
  importHex: (output) =>
    `import type * as Hex from "${relative(join(root, output), join(root, "src/primitives/Hex.ts"))}";`,
};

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

const module = (
  source: string,
  importHex: string,
  artifact: Artifact,
  withAbi: boolean,
  half: Half | undefined,
): string => {
  const abi = `/** Its ABI, as the compiler gives it. */\nexport const abi = ${JSON.stringify(artifact.abi, null, 2)} as const;\n\n`;
  return [
    `// Written by scripts/bytecode.ts from contracts/${source}. Do not edit: change the source and run it again.\n`,
    `${importHex}\n\n`,
    withAbi ? abi : "",
    [
      half !== "runtime" &&
        `/** What deploys the contract: its constructor, then its code. */\nexport const creation: Hex.Hex =\n  "${artifact.bytecode.object}";\n`,
      half !== "creation" &&
        `/** The code of the contract once it is deployed. */\nexport const runtime: Hex.Hex =\n  "${artifact.deployedBytecode.object}";\n`,
    ]
      .filter(Boolean)
      .join("\n"),
  ].join("");
};

/** Compiles every source and gives the modules that hold their bytecode. Throws when `forge` fails. */
export const generate = ({ root, targets, importHex }: Project = core): ReadonlyArray<Module> => {
  const contracts = join(root, "contracts");
  const build = spawnSync("forge", ["build", "--root", contracts], { encoding: "utf8" });
  if (build.status !== 0) {
    throw new Error(`forge build failed:\n${build.stdout}${build.stderr}${build.error ?? ""}`);
  }
  return targets.flatMap(({ sources, output, abi, unread = [], half }) =>
    names(join(contracts, sources), ".sol").flatMap((source) => {
      const artifacts = join(contracts, "out", `${source}.sol`);
      return names(artifacts, ".json").flatMap((contract): Array<Module> => {
        const artifact = JSON.parse(
          readFileSync(join(artifacts, `${contract}.json`), "utf8"),
        ) as Artifact;
        // An interface or an abstract contract has no code to write.
        if (artifact.bytecode.object === "0x" || unread.includes(contract)) return [];
        const path = join(output, `${contract}.ts`);
        const from = join(sources, `${source}.sol`);
        return [
          { path, content: module(from, importHex(output), artifact, abi, half?.(contract)) },
        ];
      });
    }),
  );
};

/** The modules checked in, as `generate` would name them: one that no source gives is stale. */
export const written = ({ root, targets }: Project = core): ReadonlyArray<string> =>
  targets.flatMap(({ output }) =>
    names(join(root, output), ".ts").map((name) => join(output, `${name}.ts`)),
  );

/** Compiles every source and writes what `generate` gives. */
export const write = (project: Project = core): void => {
  for (const { path, content } of generate(project)) {
    mkdirSync(dirname(join(project.root, path)), { recursive: true });
    writeFileSync(join(project.root, path), content);
    console.log(`wrote ${path}`);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) write();
