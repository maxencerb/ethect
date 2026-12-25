/**
 * What one bundle is made of: bytes per package, the heaviest modules, and why a module is in.
 *
 *   vpx src/size/attribute.ts <job> [file]     `ethect` by default: a file of `programs/<job>/`
 *     --top=30                       how many modules
 *     --package=@ethect/core         the modules of one package
 *     --minus=<job>[/<file>]         only what this bundle has more of than another one
 *     --why=http/Cookies             the chain of imports from the program to a module
 *     --code=<file>                  writes the bundle there, not minified
 *     --core=<tree>/packages/core    the build of another tree
 *     --bundler=esbuild
 *
 * Bytes are those of the minified output, from its source map.
 */
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { bundle, packageOf, type Bundler } from "./bundle.ts";
import { linked } from "./link.ts";
import { args, folder } from "./programs.ts";

const options = args();
const [job, library = "ethect"] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
if (job === undefined) {
  console.error("usage: vpx src/size/attribute.ts <job> [file] [--why=…] [--minus=…]");
  process.exit(1);
}
const bundler = (options.get("bundler") ?? "rolldown") as Bundler;
const core = options.get("core");
const extra = core === undefined ? {} : { resolveFrom: { "@ethect/core": linked(core) } };
const program = (path: string) => bundle(bundler, join(folder, `${path}.ts`), extra);

const name = (id: string) =>
  id
    .replace(/^.*node_modules\/(?:\.bun\/[^/]+\/node_modules\/)?/, "")
    .replace(/^.*\/packages\/(core|walletconnect)\/dist\//, "$1/")
    .replace(`${folder}/`, "");

const result = await program(`${job}/${library}`);
console.log(`${job}/${library}: ${result.min} B minified, ${result.gzip} B gzipped\n`);

const minus = options.get("minus");
const other = new Map<string, number>();
if (minus !== undefined) {
  const base = await program(minus.includes("/") ? minus : `${minus}/${library}`);
  for (const module of base.modules) other.set(module.id, module.bytes);
  console.log(
    `minus ${minus}: ${result.min - base.min} B minified, ${result.gzip - base.gzip} B gzipped\n`,
  );
}

const modules = result.modules
  .map(({ id, bytes }) => ({ id, bytes: bytes - (other.get(id) ?? 0) }))
  .filter(({ bytes }) => bytes > 0)
  .sort((a, b) => b.bytes - a.bytes);
const packages = new Map<string, number>();
for (const { id, bytes } of modules)
  packages.set(packageOf(id), (packages.get(packageOf(id)) ?? 0) + bytes);
for (const [each, bytes] of [...packages].sort((a, b) => b[1] - a[1]))
  console.log(`${String(bytes).padStart(8)}  ${each}`);

console.log("");
const only = options.get("package");
for (const { id, bytes } of modules
  .filter(({ id }) => only === undefined || packageOf(id) === only)
  .slice(0, Number(options.get("top") ?? 30)))
  console.log(`${String(bytes).padStart(8)}  ${name(id)}`);

const why = options.get("why");
if (why !== undefined) {
  // breadth first from the module back to the program: the shortest chain of imports
  const target = [...result.importers.keys()].find((id) => id.includes(why));
  const previous = new Map<string, string>([[target ?? "", ""]]);
  const queue = target === undefined ? [] : [target];
  const entry = resolve(folder, job, `${library}.ts`);
  let found: string | undefined;
  while (queue.length > 0 && found === undefined) {
    const id = queue.shift()!;
    if (resolve(id) === entry) found = id;
    for (const importer of result.importers.get(id) ?? [])
      if (!previous.has(importer)) {
        previous.set(importer, id);
        queue.push(importer);
      }
  }
  console.log(target === undefined ? `\nno module is ${why}` : `\nwhy ${name(target)}`);
  for (let id = found; id !== undefined && id !== ""; id = previous.get(id))
    console.log(`  ${name(id)}`);
}

const code = options.get("code");
if (code !== undefined) {
  const whole = await bundle(bundler, join(folder, job, `${library}.ts`), {
    ...extra,
    minify: false,
  });
  writeFileSync(code, whole.code);
}
