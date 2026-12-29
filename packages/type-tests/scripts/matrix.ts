/**
 * Type-checks the workspace under every type checker the library supports, so that a type only
 * one of them accepts, or that they read differently, fails here and not in an application.
 *
 *   node packages/type-tests/scripts/matrix.ts [--only <checker>[,<checker>…]]
 *
 * Checkers: `tsc` (TypeScript 7, the workspace compiler), `bun` (`bun check`) and `tsrs` (the
 * Rust port, which `vp check` also runs through its linter).
 * Projects: `@ethect/core`, `@ethect/walletconnect` and `@ethect/ui` with their tests, and this
 * package's fixtures, which use the built declarations through the `exports` map as an application
 * would, once under Node's module resolution and once under a bundler's. Then those of `senders.ts`
 * with `strict` alone. The three packages have to be built first.
 *
 * Then the declarations: `tsconfig.declarations.json` compiles `src/exported` with
 * `declaration: true`, as a library or a `composite` package of a monorepo is compiled. Each of
 * its files imports the modules it calls and nothing else, so a type it exports is often of a
 * module it does not import: that type has to be named through a path of the package's `exports`,
 * which has one for each module that exports types. Every checker reports a type that cannot be
 * (TS2883, TS4023). The two that write files, `tsc` and `tsrs`, also emit the declarations: what
 * they wrote must import nothing by a path into a package, must say `Receipt` for a receipt and
 * not its fields, and must type-check when it is read back as a dependency reads it
 * (`tsconfig.emitted.json`).
 *
 * Then the programs that are alone: each file of `src/exported/alone` is compiled the same way,
 * as a program of its own. None imports `@ethect/core` itself: one imports another entry point,
 * another a module by its own path. A type is named through the file that declares it, or
 * through a module the program has loaded: a public type declared in a private file is found
 * only if what the program imports loads its module. In one program with the files above, some
 * file always does. Alone, a program finds out.
 *
 * Then the table of the docs that says what to provide for each service an error names: the
 * words are those of each checker, and what the page gives makes the program compile
 * (`missing.ts`).
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as Missing from "./missing.ts";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(packageDir, "../..");
const require = createRequire(join(packageDir, "package.json"));

/** A project's directory, or its `tsconfig` file when it is not `tsconfig.json`. */
const PROJECTS = [
  "packages/core",
  "packages/walletconnect",
  "packages/ui",
  "packages/type-tests",
  "packages/type-tests/tsconfig.bundler.json",
  "packages/type-tests/tsconfig.strict.json",
];

/** Programs that export one of each thing they define or get, compiled with `declaration: true`. */
const DECLARATIONS = "packages/type-tests/tsconfig.declarations.json";
/** What that project emitted, read as a program that depends on it reads it. */
const EMITTED = "packages/type-tests/tsconfig.emitted.json";
/** Where it is emitted: the `outDir` of `tsconfig.declarations.json`. */
const emittedDir = join(packageDir, "dist/declarations");
/** The programs compiled alone with `declaration: true`: each file of this folder is one. */
const ALONE = "packages/type-tests/src/exported/alone";
/** Where the project of each is written: `dist` is ignored. */
const aloneProjects = join(packageDir, "dist/alone");

type Command = ReadonlyArray<string> | { readonly unavailable: string };

interface Checker {
  readonly id: string;
  readonly label: string;
  /** The command that checks `project` and writes nothing, or why this checker cannot run here. */
  readonly command: (project: string) => Command;
  /** The command that writes the declarations of `project`. A checker that only checks has none. */
  readonly emit?: (...projects: ReadonlyArray<string>) => Command;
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

/**
 * A compiler with the command line of `tsc`: it checks with `--noEmit`, and emits without. Several
 * projects are given to one process (`--build`), which reads what they share once: each is still a
 * program of its own.
 */
const compiler = (...bin: ReadonlyArray<string>): Pick<Checker, "command" | "emit"> => ({
  command: (project) => [...bin, "--noEmit", "--pretty", "false", "-p", project],
  emit: (...projects) => [
    ...bin,
    ...(projects.length === 1 ? ["-p"] : ["--build", "--force"]),
    ...projects,
    "--pretty",
    "false",
  ],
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

/**
 * The declarations that spell out the fields of a receipt. What a compiler writes for a value is
 * what an editor shows over it: a receipt has a name, and is shown by it.
 */
const spelledIn = (directory: string): ReadonlyArray<string> =>
  filesIn(directory).flatMap((file) =>
    /\bcumulativeGasUsed\??: bigint\b/.test(readFileSync(file, "utf8"))
      ? [`${relative(repoRoot, file)} spells out a receipt, where it could say \`Receipt\``]
      : [],
  );

/** What is wrong with the declarations that were emitted. */
const wrongIn = (directory: string): ReadonlyArray<string> => [
  ...pathsIn(directory),
  ...spelledIn(directory),
];

/**
 * The project of one file of `src/exported/alone`: the options of the declarations project,
 * and that file as the whole program. It is emitted beside the others, to be read back with them.
 */
const aloneProject = (file: string): string => {
  mkdirSync(aloneProjects, { recursive: true });
  const project = join(aloneProjects, `${basename(file, ".ts")}.json`);
  const options = {
    rootDir: join(packageDir, "src"),
    outDir: emittedDir,
    tsBuildInfoFile: `${project}.tsbuildinfo`,
  };
  writeFileSync(
    project,
    JSON.stringify({
      extends: join(repoRoot, DECLARATIONS),
      compilerOptions: options,
      include: [],
      files: [file],
    }),
  );
  return project;
};

/** A project for each program that is compiled alone. */
const aloneProjectsOf = (): ReadonlyArray<string> =>
  readdirSync(join(repoRoot, ALONE))
    .filter((name) => name.endsWith(".ts"))
    .toSorted()
    .map((name) => aloneProject(join(repoRoot, ALONE, name)));

const main = (): number => {
  for (const built of ["packages/core/dist", "packages/walletconnect/dist", "packages/ui/dist"]) {
    if (existsSync(join(repoRoot, built, "index.d.mts"))) continue;
    console.error(`${built} is missing: run \`vp run -r build\` first.`);
    return 1;
  }
  // a checker that cannot run is a failure in CI, where every one of them is installed
  const strict = process.env["CI"] !== undefined && process.env["CI"] !== "";
  let failures = 0;
  let skipped = 0;

  /**
   * Runs the commands of a checker on a project, one line for all of them: one command for a
   * project, one for each program of a folder. `then` looks at what they left when they passed.
   */
  const run = (
    checker: Checker,
    project: string,
    commands: ReadonlyArray<Command>,
    then: () => ReadonlyArray<string> = () => [],
  ): boolean => {
    const cell = `${checker.label.padEnd(13)} ${project}`;
    const unavailable = commands.find((command) => "unavailable" in command);
    if (unavailable !== undefined && "unavailable" in unavailable) {
      console.log(`${strict ? "FAIL" : "skip"}  ${cell}  (${unavailable.unavailable})`);
      if (strict) failures += 1;
      else skipped += 1;
      return false;
    }
    const started = performance.now();
    const failed = commands.flatMap((command) => {
      if ("unavailable" in command) return [];
      const [bin = "", ...args] = command;
      const ran = spawnSync(bin, args, { cwd: repoRoot, encoding: "utf8" });
      return ran.status === 0 ? [] : [{ bin, args, ran }];
    });
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    const found = failed.length === 0 ? then() : [];
    if (failed.length === 0 && found.length === 0) {
      console.log(`ok    ${cell}  (${seconds} s)`);
      return true;
    }
    failures += 1;
    if (found.length > 0) {
      console.log(`FAIL  ${cell}  (what was emitted)`);
      console.log(report(found.join("\n")));
    }
    if (failed.length > 0) {
      const whys = failed.map(({ ran }) =>
        ran.error === undefined ? `exit ${ran.status}` : ran.error.message,
      );
      const why = commands.length === 1 ? whys[0] : `${failed.length} of ${commands.length} failed`;
      console.log(`FAIL  ${cell}  (${why})`);
    }
    for (const { bin, args, ran } of failed) {
      console.log(report(`${ran.stdout}${ran.stderr}`));
      console.log(`    rerun: ${[relative(repoRoot, bin) || bin, ...args].join(" ")}`);
    }
    return false;
  };

  const table = Missing.rows(repoRoot);
  const gaps = Missing.unmatched(repoRoot, table);
  if (gaps.length > 0) {
    failures += 1;
    console.log(`FAIL  ${"the page".padEnd(13)} what is missing\n${report(gaps.join("\n"))}`);
  }
  const missing = gaps.length > 0 ? undefined : Missing.projects(packageDir, table);

  const alone = aloneProjectsOf();
  const each = `${ALONE} (${alone.length} programs, each alone)`;
  for (const checker of selectedCheckers(process.argv.slice(2))) {
    for (const project of PROJECTS) {
      run(checker, project, [checker.command(join(repoRoot, project))]);
    }
    if (missing !== undefined) {
      const label = `what is missing, as the docs say it (${table.length} names)`;
      const command = checker.command(missing.without);
      if (!("unavailable" in command)) {
        const [bin = "", ...args] = command;
        const { stdout, stderr } = spawnSync(bin, args, { cwd: repoRoot, encoding: "utf8" });
        const wrong = Missing.misquoted(table, `${stdout}${stderr}`);
        if (wrong.length > 0) {
          failures += 1;
          console.log(`FAIL  ${checker.label.padEnd(13)} ${label}\n${report(wrong.join("\n"))}`);
        }
      }
      run(checker, label, [checker.command(missing.provided)]);
    }
    const { emit } = checker;
    if (emit === undefined) {
      run(checker, DECLARATIONS, [checker.command(join(repoRoot, DECLARATIONS))]);
      run(checker, each, alone.map(checker.command));
      continue;
    }
    // what an earlier checker emitted is not what this one is asked about
    rmSync(emittedDir, { recursive: true, force: true });
    const emitted = run(checker, DECLARATIONS, [emit(join(repoRoot, DECLARATIONS))], () =>
      wrongIn(emittedDir),
    );
    const emittedAlone = run(checker, each, [emit(...alone)], () => wrongIn(emittedDir));
    if (emitted && emittedAlone) run(checker, EMITTED, [checker.command(join(repoRoot, EMITTED))]);
  }
  if (skipped > 0) console.log(`\n${skipped} check(s) skipped: not every checker is installed.`);
  if (failures > 0) console.log(`\n${failures} check(s) failed.`);
  return failures > 0 ? 1 : 0;
};

process.exitCode = main();
