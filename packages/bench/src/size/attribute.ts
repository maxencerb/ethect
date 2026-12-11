/**
 * What one bundle is made of: bytes per package, the heaviest modules, and why a module is in.
 *
 *   vpx src/size/attribute.ts <program> [library]       ethect by default
 *     --bundler=rolldown|esbuild    rolldown by default
 *     --package=@ethect/core        the package whose modules are listed (all, by default)
 *     --top=30                      how many modules
 *     --why=normalize/data          the chain of imports from the program to a module
 *     --minus=<program>[/<library>]  only what this bundle has more of than another one, by module
 *     --code=<file>                 also writes the bundle unminified (rolldown: one region per module)
 *     --src                         bundles the source of `@ethect/core`, marked as its build marks it
 *     --core=<path to packages/core>  another tree's `@ethect/core` (its `src` with --src, else `dist`)
 *
 * esbuild's bytes are those of the minified output. rolldown's are rendered before minification:
 * compare them with each other, not with the sizes of `run.ts`.
 */
import { writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { bundle, corePath, packageOf, type Bundler, type BundleOptions } from "./bundle.ts";
import { linked } from "./link.ts";
import { args, folder } from "./programs.ts";

const options = args();
const [program, library = "ethect"] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (program === undefined) {
  console.error("usage: vpx src/size/attribute.ts <program> [library] [--bundler=…] [--why=…]");
  process.exit(1);
}
const bundler = (options.get("bundler") ?? "rolldown") as Bundler;
const top = Number(options.get("top") ?? 30);
const only = options.get("package");
const why = options.get("why");

/** A tree of `@ethect/core` other than the installed one: its `src` (with the marks), or its `dist`. */
export const coreOptions = async (core: string, src: boolean): Promise<BundleOptions> => {
  if (!src) return { resolveFrom: { "@ethect/core": linked(core) } };
  const config = (await import(pathToFileURL(join(core, "vite.config.ts")).href)) as {
    pureDefinitions: { transform: (...args: Array<never>) => unknown };
  };
  const marks = config.pureDefinitions;
  const root = `${resolve(core, "src")}/`;
  return {
    alias: { "@ethect/core": join(core, "src") },
    plugins: [
      {
        name: "pure-definitions",
        // only on the library's own modules: never on the program
        transform(this: unknown, code: string, id: string) {
          if (!id.startsWith(root)) return null;
          return (marks.transform as (this: unknown, code: string, id: string) => unknown).call(
            this,
            code,
            id,
          ) as never;
        },
      } as never,
    ],
  };
};

const core = options.get("core") ?? resolve(folder, "..", "..", "..", "..", "core");
const src = options.get("src") !== undefined;
const extra = src || options.get("core") !== undefined ? await coreOptions(core, src) : {};
const entry = join(folder, program, `${library}.ts`);
const result = await bundle(bundler, entry, extra);
if (src && bundler === "esbuild")
  console.error("note: esbuild bundles src without the pure marks: compare with care");

const name = (id: string) => {
  const pkg = packageOf(id);
  if (pkg === "@ethect/core") return `core/${corePath(id)}`;
  const inPackage = id.replace(/^.*node_modules\/(?:\.bun\/[^/]+\/node_modules\/)?/, "");
  return pkg === "program" || pkg === "other" ? relative(folder, id) : inPackage;
};

const total = result.modules.reduce((sum, module) => sum + module.bytes, 0);
const byPackage = new Map<string, number>();
for (const module of result.modules)
  byPackage.set(packageOf(module.id), (byPackage.get(packageOf(module.id)) ?? 0) + module.bytes);

console.log(`${program} / ${library} / ${bundler}${src ? " (src)" : ""}`);
console.log(`  minified ${result.min} B, gzip ${result.gzip} B, brotli ${result.brotli} B`);
console.log(`  modules: ${result.modules.filter((module) => module.bytes > 0).length} kept\n`);
console.log("by package");
for (const [pkg, bytes] of [...byPackage].sort((a, b) => b[1] - a[1]))
  console.log(
    `  ${pkg.padEnd(28)} ${String(bytes).padStart(8)}  ${((bytes / total) * 100).toFixed(1).padStart(5)}%`,
  );

const minus = options.get("minus");
const other = new Map<string, number>();
if (minus !== undefined) {
  const [otherProgram, otherLibrary = library] = minus.split("/");
  const base = await bundle(bundler, join(folder, otherProgram!, `${otherLibrary}.ts`), extra);
  for (const module of base.modules) other.set(module.id, module.bytes);
  console.log(`\nminus ${otherProgram}/${otherLibrary}: ${result.min - base.min} B minified`);
}
const listed = result.modules
  .map((module) => ({ ...module, bytes: module.bytes - (other.get(module.id) ?? 0) }))
  .filter((module) => module.bytes > 0 && (only === undefined || packageOf(module.id) === only))
  .sort((a, b) => b.bytes - a.bytes);
const sum = listed.reduce((total, module) => total + module.bytes, 0);
console.log(
  `\nheaviest modules${only === undefined ? "" : ` of ${only}`}${minus === undefined ? "" : ` beyond ${minus}`} (${listed.length}, ${sum} B)`,
);
for (const module of listed.slice(0, top))
  console.log(`  ${String(module.bytes).padStart(8)}  ${name(module.id)}`);

if (why !== undefined) {
  // breadth first from the module back to the program: the shortest chain of imports
  const target = [...result.importers.keys(), ...result.modules.map((module) => module.id)].find(
    (id) => id.includes(why),
  );
  if (target === undefined) console.log(`\nno module matches ${why}`);
  else {
    const previous = new Map<string, string>([[target, ""]]);
    const queue = [target];
    let found: string | undefined;
    while (queue.length > 0 && found === undefined) {
      const id = queue.shift()!;
      if (resolve(id) === resolve(entry)) found = id;
      for (const importer of result.importers.get(id) ?? [])
        if (!previous.has(importer)) {
          previous.set(importer, id);
          queue.push(importer);
        }
    }
    console.log(`\nwhy ${name(target)}`);
    for (let id = found; id !== undefined && id !== ""; id = previous.get(id))
      console.log(`  ${name(id)}`);
  }
}

const code = options.get("code");
if (code !== undefined) {
  const unminified = await bundle(bundler, entry, { ...extra, minify: false });
  writeFileSync(code, unminified.code);
  console.log(`\nunminified bundle written to ${code}`);
}
