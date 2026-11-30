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
 *
 * Then the declarations: `tsconfig.declarations.json` compiles `src/exported` with
 * `declaration: true`, as a library or a `composite` package of a monorepo is compiled. Each of
 * its files imports the modules it calls and nothing else, so a type it exports is often of a
 * module it does not import: that type has to be named through a path of the package's `exports`,
 * which has one for each module that exports types. Every checker reports a type that cannot be
 * (TS2883, TS4023). The two that write files, `tsc` and `tsrs`, also emit the declarations: what
 * they wrote must import nothing by a path into a package, and must type-check when it is read
 * back as a dependency reads it (`tsconfig.emitted.json`).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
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

/** Programs that export one of each thing they define or get, compiled with `declaration: true`. */
const DECLARATIONS = "packages/type-tests/tsconfig.declarations.json";
/** What that project emitted, read as a program that depends on it reads it. */
const EMITTED = "packages/type-tests/tsconfig.emitted.json";
/** Where it is emitted: the `outDir` of `tsconfig.declarations.json`. */
const emittedDir = join(packageDir, "dist/declarations");

type Command = ReadonlyArray<string> | { readonly unavailable: string };

interface Checker {
  readonly id: string;
  readonly label: string;
  /** The command that checks `project` and writes nothing, or why this checker cannot run here. */
  readonly command: (project: string) => Command;
  /** The command that writes the declarations of `project`. A checker that only checks has none. */
  readonly emit?: (project: string) => Command;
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

/** A compiler with the command line of `tsc`: it checks with `--noEmit`, and emits without. */
const compiler = (...bin: ReadonlyArray<string>): Pick<Checker, "command" | "emit"> => ({
  command: (project) => [...bin, "--noEmit", "--pretty", "false", "-p", project],
  emit: (project) => [...bin, "--pretty", "false", "-p", project],
});

const CHECKERS: ReadonlyArray<Checker> = [
  {
    id: "tsc",
    label: "TypeScript 7",
    ...compiler(
      process.execPath,
      join(dirname(require.resolve("typescript/package.json")), "bin/tsc"),
    ),
  },
  // it reports what cannot be named in a declaration, and writes no file
  { id: "bun", label: "bun check", command: bunCheck },
  { id: "tsrs", label: "tsrs", ...compiler(join(packageDir, "node_modules/.bin/tsrs")) },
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

/** Every file under a directory. */
const filesIn = (directory: string): ReadonlyArray<string> =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesIn(join(directory, entry.name)) : [join(directory, entry.name)],
  );

/** A specifier that reaches into a package by its folders, or names a file of this machine. */
const INTO_A_PACKAGE = /^\/|node_modules|\/dist\/|\/internal\//;

/**
 * The modules the emitted declarations import by a path: a file of this machine, or a folder of
 * a package that its `exports` does not open. A program that depends on those declarations could
 * not resolve them. A module of a package is named by a specifier, and another file of the
 * program by its place beside this one.
 */
const pathsIn = (directory: string): ReadonlyArray<string> =>
  filesIn(directory).flatMap((file) =>
    [...readFileSync(file, "utf8").matchAll(/(?:\bfrom\s*|\bimport\(\s*)["']([^"']+)["']/g)]
      .map((match) => match[1] ?? "")
      .filter(
        (specifier) =>
          INTO_A_PACKAGE.test(specifier) ||
          // a relative path stays among what was emitted
          (specifier.startsWith(".") &&
            relative(directory, resolve(dirname(file), specifier)).startsWith("..")),
      )
      .map((specifier) => `${relative(repoRoot, file)} imports "${specifier}"`),
  );

const main = (): number => {
  if (!existsSync(join(repoRoot, "packages/core/dist/index.d.mts"))) {
    console.error("packages/core/dist is missing: run `vp run -r build` first.");
    return 1;
  }
  // a checker that cannot run is a failure in CI, where every one of them is installed
  const strict = process.env["CI"] !== undefined && process.env["CI"] !== "";
  let failures = 0;
  let skipped = 0;

  /** Runs one command of a checker on a project. `then` looks at what it left when it passed. */
  const run = (
    checker: Checker,
    project: string,
    command: Command,
    then: () => ReadonlyArray<string> = () => [],
  ): boolean => {
    const cell = `${checker.label.padEnd(13)} ${project}`;
    if ("unavailable" in command) {
      console.log(`${strict ? "FAIL" : "skip"}  ${cell}  (${command.unavailable})`);
      if (strict) failures += 1;
      else skipped += 1;
      return false;
    }
    const [bin = "", ...args] = command;
    const started = performance.now();
    const ran = spawnSync(bin, args, { cwd: repoRoot, encoding: "utf8" });
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    const found = ran.status === 0 ? then() : [];
    if (ran.status === 0 && found.length === 0) {
      console.log(`ok    ${cell}  (${seconds} s)`);
      return true;
    }
    failures += 1;
    const why = ran.error === undefined ? `exit ${ran.status}` : ran.error.message;
    console.log(`FAIL  ${cell}  (${found.length > 0 ? "a path in what was emitted" : why})`);
    console.log(report(`${ran.stdout}${ran.stderr}${found.join("\n")}`));
    console.log(`    rerun: ${[relative(repoRoot, bin) || bin, ...args].join(" ")}`);
    return false;
  };

  for (const checker of selectedCheckers(process.argv.slice(2))) {
    for (const project of PROJECTS) {
      run(checker, project, checker.command(join(repoRoot, project)));
    }
    if (checker.emit === undefined) {
      run(checker, DECLARATIONS, checker.command(join(repoRoot, DECLARATIONS)));
      continue;
    }
    // what an earlier checker emitted is not what this one is asked about
    rmSync(emittedDir, { recursive: true, force: true });
    const emitted = run(checker, DECLARATIONS, checker.emit(join(repoRoot, DECLARATIONS)), () =>
      pathsIn(emittedDir),
    );
    if (emitted) run(checker, EMITTED, checker.command(join(repoRoot, EMITTED)));
  }
  if (skipped > 0) console.log(`\n${skipped} check(s) skipped: not every checker is installed.`);
  if (failures > 0) console.log(`\n${failures} check(s) failed.`);
  return failures > 0 ? 1 : 0;
};

process.exitCode = main();
