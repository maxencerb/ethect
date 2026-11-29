/**
 * Type-checks the workspace under every type checker the library supports, so that a type only
 * one of them accepts, or that they read differently, fails here and not in an application.
 *
 *   node packages/type-tests/scripts/matrix.ts [--only <checker>[,<checker>…]]
 *
 * Checkers: `tsc` (TypeScript 7, the workspace compiler), `bun` (`bun check`) and `tsrs` (the
 * Rust port, which `vp check` also runs through its linter).
 * Projects: `@ethect/core` with its tests, and this package's fixtures, which use the built
 * declarations through the `exports` map as an application would, once under Node's module
 * resolution and once under a bundler's. The library has to be built first.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(packageDir, "../..");
const require = createRequire(join(packageDir, "package.json"));

/** A project's directory, or its `tsconfig` file when it is not `tsconfig.json`. */
const PROJECTS = [
  "packages/core",
  "packages/type-tests",
  "packages/type-tests/tsconfig.bundler.json",
];

interface Checker {
  readonly id: string;
  readonly label: string;
  /** The command that checks `project`, or why this checker cannot run here. */
  readonly command: (project: string) => ReadonlyArray<string> | { readonly unavailable: string };
}

/** `bun check` exists since Bun 1.4.3. */
const bunCheck: Checker["command"] = (project) => {
  const version = spawnSync("bun", ["--version"], { encoding: "utf8" });
  if (version.error !== undefined || version.status !== 0) {
    return { unavailable: "bun is not installed" };
  }
  const [major = 0, minor = 0, patch = 0] = version.stdout.trim().split(".").map(Number);
  if (major < 1 || (major === 1 && (minor < 4 || (minor === 4 && patch < 3)))) {
    return { unavailable: `bun ${version.stdout.trim()} has no \`bun check\` (needs 1.4.3)` };
  }
  // --no-script: a package with a `check` script would have it run instead
  return ["bun", "check", "--no-script", "--no-pretty", "-p", project];
};

const CHECKERS: ReadonlyArray<Checker> = [
  {
    id: "tsc",
    label: "TypeScript 7",
    command: (project) => [
      process.execPath,
      join(dirname(require.resolve("typescript/package.json")), "bin/tsc"),
      "--noEmit",
      "--pretty",
      "false",
      "-p",
      project,
    ],
  },
  { id: "bun", label: "bun check", command: bunCheck },
  {
    id: "tsrs",
    label: "tsrs",
    command: (project) => [
      join(packageDir, "node_modules/.bin/tsrs"),
      "--noEmit",
      "--pretty",
      "false",
      "-p",
      project,
    ],
  },
];

const selectedCheckers = (argv: ReadonlyArray<string>): ReadonlyArray<Checker> => {
  const flag = argv.indexOf("--only");
  if (flag === -1) return CHECKERS;
  const ids = (argv[flag + 1] ?? "").split(",").filter((id) => id !== "");
  const unknown = ids.filter((id) => !CHECKERS.some((checker) => checker.id === id));
  if (ids.length === 0 || unknown.length > 0) {
    const known = CHECKERS.map((checker) => checker.id).join(", ");
    throw new Error(`--only takes checker ids among ${known}; got "${argv[flag + 1] ?? ""}"`);
  }
  return CHECKERS.filter((checker) => ids.includes(checker.id));
};

/** What a checker printed, with the absolute paths of this machine shortened. */
const report = (output: string): string =>
  output
    .trim()
    .split("\n")
    .slice(0, 60)
    .map((line) => `    ${line.replaceAll(`${repoRoot}/`, "")}`)
    .join("\n");

const main = (): number => {
  if (!existsSync(join(repoRoot, "packages/core/dist/index.d.mts"))) {
    console.error("packages/core/dist is missing: run `vp run -r build` first.");
    return 1;
  }
  // a checker that cannot run is a failure in CI, where every one of them is installed
  const strict = process.env["CI"] !== undefined && process.env["CI"] !== "";
  let failures = 0;
  let skipped = 0;
  for (const checker of selectedCheckers(process.argv.slice(2))) {
    for (const project of PROJECTS) {
      const cell = `${checker.label.padEnd(13)} ${project}`;
      const command = checker.command(join(repoRoot, project));
      if ("unavailable" in command) {
        console.log(`${strict ? "FAIL" : "skip"}  ${cell}  (${command.unavailable})`);
        if (strict) failures += 1;
        else skipped += 1;
        continue;
      }
      const [bin = "", ...args] = command;
      const started = performance.now();
      const run = spawnSync(bin, args, { cwd: repoRoot, encoding: "utf8" });
      const seconds = ((performance.now() - started) / 1000).toFixed(1);
      if (run.status === 0) {
        console.log(`ok    ${cell}  (${seconds} s)`);
        continue;
      }
      failures += 1;
      const why = run.error === undefined ? `exit ${run.status}` : run.error.message;
      console.log(`FAIL  ${cell}  (${why})`);
      console.log(report(`${run.stdout}${run.stderr}`));
      console.log(`    rerun: ${[relative(repoRoot, bin) || bin, ...args].join(" ")}`);
    }
  }
  if (skipped > 0) console.log(`\n${skipped} check(s) skipped: not every checker is installed.`);
  if (failures > 0) console.log(`\n${failures} check(s) failed.`);
  return failures > 0 ? 1 : 0;
};

process.exitCode = main();
