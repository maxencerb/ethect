/**
 * The programs of the size suite: one folder per job in `programs/`, one file per library in it.
 * Each file is the shortest honest program for the job. A library that has no way to write a job
 * has no file for it.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const here = dirname(fileURLToPath(import.meta.url));
export const folder = join(here, "programs");

/** The jobs, in the order of the table, as a person says them. */
export const jobs = {
  balance: "read a balance",
  "contract-read": "read a contract, typed",
  "twenty-tokens": "read twenty tokens",
  name: "resolve a name",
  "watch-events": "watch events",
  send: "send from a key",
  deploy: "deploy a contract",
  "page-send": "send with `window.ethereum`",
  "connect-send": "list wallets, connect, send",
  "sign-in": "sign in (SIWE)",
  "sponsored-account": "a sponsored smart account",
  "passkey-account": "a passkey account",
  "safe-propose": "propose to a Safe",
  walletconnect: "a WalletConnect session",
  verify: "recover who signed",
  "decode-logs": "decode logs",
} as const;
export type Job = keyof typeof jobs;

/**
 * The columns. `viem` is written as its documentation writes it, with `createPublicClient` or
 * `createWalletClient`, which hold every action. `viem-actions` is written to be small: a bare
 * `createClient`, and the actions one by one. `feature` is the package people use for the job.
 */
export const libraries = ["ethect", "viem-actions", "viem", "ethers", "ox", "feature"] as const;
export type Library = (typeof libraries)[number];

/** The package people use for a job that has one of its own: its file, and what it is with. */
export const features: { readonly [K in Job]?: { readonly file: string; readonly name: string } } =
  {
    "connect-send": { file: "wagmi", name: "@wagmi/core" },
    "sign-in": { file: "siwe", name: "siwe, ethers" },
    "sponsored-account": { file: "permissionless", name: "permissionless, viem" },
    "safe-propose": { file: "protocol-kit", name: "protocol-kit, api-kit" },
    walletconnect: { file: "sign-client", name: "sign-client" },
  };

export interface Program {
  readonly job: Job;
  readonly library: Library;
  readonly file: string;
}

export const programs = (): ReadonlyArray<Program> =>
  (Object.keys(jobs) as Array<Job>).flatMap((job) =>
    libraries.flatMap((library) => {
      const name = library === "feature" ? features[job]?.file : library;
      const file = join(folder, job, `${name}.ts`);
      return name !== undefined && existsSync(file) ? [{ job, library, file }] : [];
    }),
  );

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
