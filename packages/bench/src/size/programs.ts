/**
 * The programs of the size suite: one folder per program in `programs/`, one file per library
 * in it (`ethect.ts`, `viem.ts`, `ox.ts`, `effect.ts`). A library that cannot write a program
 * simply has no file for it. `wallet-app` is a whole page: with React, without, and React alone.
 */
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const here = dirname(fileURLToPath(import.meta.url));
export const folder = join(here, "programs");

/** The order of the table: from the smallest program to the largest, then the baselines. */
export const order = [
  "checksum",
  "keccak256",
  "abi",
  "get-balance",
  "erc20-read",
  "multicall",
  "get-logs",
  "send-tx",
  "transfer",
  "wallet-transfer",
  "sign",
  "sign-message",
  "wallet-login",
  "wallet-app",
  "ens",
  "watch-ws",
  "kitchen-sink",
  "effect-runtime",
  "effect-error",
  "effect-http",
] as const;

/**
 * The order of the libraries in the table. `viem-actions` is viem written to be shaken: a bare
 * `createClient` and the actions imported one by one from `viem/actions`, where `viem` is the
 * `createPublicClient` of its docs, which holds every public action.
 */
export const libraries = [
  "ethect",
  "ethect-no-react",
  "react",
  "ethect-subpaths",
  "viem",
  "viem-actions",
  "ox",
  "effect",
  "effect-subpaths",
] as const;
export type Library = string;

export interface Program {
  readonly name: string;
  readonly library: Library;
  readonly file: string;
}

export const programs = (): ReadonlyArray<Program> => {
  const names = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort(
      (a, b) =>
        (order.indexOf(a as never) + 1 || 99) - (order.indexOf(b as never) + 1 || 99) ||
        a.localeCompare(b),
    );
  const rank = (library: string) => libraries.indexOf(library as never) + 1 || 99;
  return names.flatMap((name) =>
    readdirSync(join(folder, name))
      .filter((file) => file.endsWith(".ts"))
      .map((file) => file.slice(0, -3))
      .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
      .map((library) => ({ name, library, file: join(folder, name, `${library}.ts`) })),
  );
};

/** `--name=value` and `--flag` arguments. */
export const args = (argv: ReadonlyArray<string> = process.argv.slice(2)) => {
  const found = new Map<string, string>();
  for (const arg of argv) {
    const match = /^--([^=]+)(?:=(.*))?$/.exec(arg);
    if (match !== null) found.set(match[1]!, match[2] ?? "true");
  }
  const list = (name: string) => found.get(name)?.split(",").filter(Boolean);
  return { get: (name: string) => found.get(name), list };
};
