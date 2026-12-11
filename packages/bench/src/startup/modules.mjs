// How many modules `import(specifier)` evaluates, and how many bytes of source, counted by a
// load hook. A run of its own: the hook costs time. Prints JSON.
import { registerHooks } from "node:module";

const loaded = new Map();
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (url.startsWith("file:") && !loaded.has(url)) {
      const source = result.source;
      const bytes =
        source === undefined || source === null
          ? 0
          : typeof source === "string"
            ? Buffer.byteLength(source)
            : source.byteLength;
      loaded.set(url, bytes);
    }
    return result;
  },
});

const specifiers = process.argv.slice(2);
for (const specifier of specifiers) await import(specifier);
const byPackage = {};
for (const [url, bytes] of loaded) {
  const path = decodeURIComponent(new URL(url).pathname);
  const match = /node_modules\/(?:\.bun\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/.exec(path);
  const name = /\/packages\/core\//.test(path) ? "@ethect/core" : match ? match[1] : "other";
  byPackage[name] ??= { modules: 0, bytes: 0 };
  byPackage[name].modules += 1;
  byPackage[name].bytes += bytes;
}
// the probe itself is not counted
delete byPackage.other;
const modules = Object.values(byPackage).reduce((sum, each) => sum + each.modules, 0);
const bytes = Object.values(byPackage).reduce((sum, each) => sum + each.bytes, 0);
process.stdout.write(JSON.stringify({ modules, bytes, byPackage }));
