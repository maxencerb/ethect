/**
 * Tries the packages on another Effect than the one of the lockfile, before somebody who installs them
 * does: the job `effect` of `.github/workflows/night.yml`.
 *
 *   node packages/core/scripts/try-effect.ts newest     the newest of npm
 *   node packages/core/scripts/try-effect.ts oldest     the first one that the packages accept
 *   node packages/core/scripts/try-effect.ts 4.3.0      this version
 *
 * The packages accept each later 4.x, and their types name modules of Effect that a minor release may
 * change (`effect/http`, `effect/socket`), or a patch (`effect/ui`). The lockfile holds one version, so no
 * other check sees what a later one changed, nor a function that a package uses and the first one lacks.
 *
 * It clones the last commit in a temporary folder, writes the versions in the catalog there, and runs
 * what needs no node, though two tests of a keystore ask `cast`, of Foundry. Nothing changes in this
 * repository. When the lockfile has that version, it says so and stops.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));

/** What is run in the copy, each even when one before it failed: together they say what broke. */
const steps: ReadonlyArray<readonly [what: string, command: string]> = [
  ["The packages build", "vp run build:packages"],
  ["Types and lint", "vp check --no-fmt"],
  ["Types of the examples", "vp run typecheck:apps"],
  ...["core", "walletconnect", "ui"].map(
    (name) =>
      [
        `Tests of ${name} that need no node`,
        `cd packages/${name} && vp test run --exclude '**/*.anvil.test.{ts,tsx}'`,
      ] as const,
  ),
  ["The page with the wallet button builds", "vp run @ethect/example-connect#build"],
];

const isEffect = (name: string) => name === "effect" || name.startsWith("@effect/");

type Catalog = Record<string, string>;
type Manifest = { catalog: Catalog; catalogs: Record<string, Catalog> };
const read = (folder: string) =>
  JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as Manifest;
const catalogs = (manifest: Manifest) => [manifest.catalog, ...Object.values(manifest.catalogs)];

/** The version that the lockfile holds. */
const lock = readFileSync(join(root, "bun.lock"), "utf8");
const locked = (name: string) => lock.split(`"${name}": ["${name}@`)[1]?.split('"')[0];

/** The version that `npm install` takes. A registry that is away for a moment is asked again. */
const newest = async (name: string): Promise<string> => {
  const ask = async () => {
    const response = await fetch(`https://registry.npmjs.org/${name}/latest`, {
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`npm answers ${response.status} for ${name}`);
    return ((await response.json()) as { version: string }).version;
  };
  return ask().catch(ask);
};

const say = (text: string) => {
  console.log(text);
  const summary = process.env["GITHUB_STEP_SUMMARY"];
  if (summary) appendFileSync(summary, `${text}\n`);
};

const which = process.argv[2] ?? "newest";
/** The first version that a range takes: `^4.2.2` begins there. */
const oldest = () => read(root).catalog["effect"]!.replace(/^\^/, "");
const asked = which === "newest" ? undefined : which === "oldest" ? oldest() : which;
const names = catalogs(read(root)).flatMap(Object.keys).filter(isEffect);
const versions = new Map(
  await Promise.all(names.map(async (name) => [name, asked ?? (await newest(name))] as const)),
);

const changed = names.filter((name) => locked(name) !== versions.get(name));
say(`## Effect ${versions.get("effect")}\n`);
if (changed.length === 0) {
  say(`The lockfile has it: \`effect\` ${locked("effect")}. The other checks ran on it.`);
  process.exit();
}
for (const name of changed) say(`- \`${name}\` ${locked(name)} → ${versions.get(name)}`);

const copy = mkdtempSync(join(tmpdir(), "ethect-effect-"));
const run = (command: string, cwd = copy) => {
  console.log(`\n$ ${command}`);
  return spawnSync(command, { cwd, shell: true, stdio: "inherit" }).status === 0;
};

try {
  if (!run(`git clone --quiet --depth 1 "file://${root}" "${copy}"`, root))
    throw new Error("The copy could not be made");
  const manifest = read(copy);
  for (const catalog of catalogs(manifest))
    for (const name of Object.keys(catalog)) catalog[name] = versions.get(name) ?? catalog[name]!;
  writeFileSync(join(copy, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  // A package that Effect starts to need waits three days, unless `bunfig.toml` has its name: that fails
  // here, and says which. The scripts of packages do not run.
  const installed = run("vp install --no-frozen-lockfile --ignore-scripts");
  say(`\n${installed ? "✅" : "❌"} It installs`);
  const results = installed ? steps.map(([what, command]) => [what, run(command)] as const) : [];
  for (const [what, passed] of results) say(`${passed ? "✅" : "❌"} ${what}`);
  if (!installed || results.some(([, passed]) => !passed)) process.exitCode = 1;
} finally {
  rmSync(copy, { recursive: true, force: true });
}
