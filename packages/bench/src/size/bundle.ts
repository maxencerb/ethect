/**
 * Bundles one program with rolldown (through `build` of `vite-plus`) or esbuild, minified,
 * for the browser, and gives its size: raw bytes, gzip -9 and brotli -11, with what each
 * module of the output weighs.
 *
 * A program is a file: it imports the published packages as an application does, so
 * `@ethect/core` is its built `dist` (`workspace:*`), and Effect is bundled with it.
 */
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { build as esbuildBuild, type Metafile } from "esbuild";
import { build as viteBuild, type Plugin } from "vite-plus";

export type Bundler = "rolldown" | "esbuild";

export interface Size {
  /** Bytes of the minified output. */
  readonly min: number;
  readonly gzip: number;
  readonly brotli: number;
}

/** Bytes of the output that come from one input module. */
export interface ModuleShare {
  readonly id: string;
  /** Bytes of the output, as it is written: minified, unless `minify` is false. */
  readonly bytes: number;
}

export interface Bundled extends Size {
  readonly code: string;
  readonly modules: ReadonlyArray<ModuleShare>;
  /** Each module, and the modules that import it (before tree-shaking). */
  readonly importers: Importers;
  /** esbuild only: for `analyzeMetafile`. */
  readonly metafile?: Metafile;
}

export const sizeOf = (code: string): Size => {
  const buffer = Buffer.from(code, "utf8");
  return {
    min: buffer.length,
    gzip: gzipSync(buffer, { level: 9 }).length,
    brotli: brotliCompressSync(buffer, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 11,
        [constants.BROTLI_PARAM_SIZE_HINT]: buffer.length,
      },
    }).length,
  };
};

export interface BundleOptions {
  /** Rolldown plugins put before the bundling: the pure marks, when the input is `src`. */
  readonly plugins?: ReadonlyArray<Plugin>;
  /** Module specifiers resolved elsewhere: `@ethect/core` to another tree. */
  readonly alias?: Readonly<Record<string, string>>;
  /**
   * Packages resolved as if imported from another directory, through their `exports`:
   * `{ "@ethect/core": dir }` where `dir/node_modules/@ethect/core` is another build.
   */
  readonly resolveFrom?: Readonly<Record<string, string>>;
  /** Not bundled. */
  readonly external?: ReadonlyArray<string>;
  /** Minified, by default. Unminified, rolldown writes a `//#region <module>` before each module. */
  readonly minify?: boolean;
}

/** An edge of the module graph: who imports a module. For the chain that keeps a module. */
export type Importers = ReadonlyMap<string, ReadonlyArray<string>>;

/** Whether `source` is `name` or one of its paths. */
const isOf = (source: string, name: string) => source === name || source.startsWith(`${name}/`);

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * What each module weighs in the output, from its source map: each character belongs to the module
 * of the mapping before it. What the bundler says of a module (`renderedLength`) counts code that
 * the minifier drops.
 */
const weigh = (
  code: string,
  map: { readonly mappings: string; readonly sources: ReadonlyArray<string | null> },
): ReadonlyArray<ModuleShare> => {
  const bytes = new Map<string, number>();
  const lines = code.split("\n");
  let source = 0;
  map.mappings.split(";").forEach((line, at) => {
    const text = lines[at] ?? "";
    let column = 0;
    let owner = "glue";
    const until = (end: number) => {
      if (end > column)
        bytes.set(owner, (bytes.get(owner) ?? 0) + Buffer.byteLength(text.slice(column, end)));
      column = end;
    };
    let next = 0;
    for (const segment of line === "" ? [] : line.split(",")) {
      const fields: Array<number> = [];
      let value = 0;
      let shift = 0;
      for (const character of segment) {
        const digit = DIGITS.indexOf(character);
        value += (digit & 31) << shift;
        shift += 5;
        if (digit < 32) {
          fields.push(value & 1 ? -(value >> 1) : value >> 1);
          value = shift = 0;
        }
      }
      next += fields[0]!;
      until(next);
      if (fields.length > 1) {
        source += fields[1]!;
        owner = map.sources[source] ?? "glue";
      }
    }
    until(text.length);
  });
  // written from the folder that vite would put the file in
  return [...bytes].map(([id, size]) => ({ id: resolve("dist/assets", id), bytes: size }));
};

const rolldown = async (entry: string, options: BundleOptions): Promise<Bundled> => {
  const importers = new Map<string, ReadonlyArray<string>>();
  // resolved by hand, through the package's `exports`: the resolver of the build keeps the
  // first place it found a package in, whatever the importer
  const elsewhere: Plugin = {
    name: "resolve-from",
    enforce: "pre",
    resolveId(source) {
      const name = Object.keys(options.resolveFrom ?? {}).find((each) => isOf(source, each));
      if (name === undefined) return null;
      return realpathSync(
        createRequire(join(options.resolveFrom![name]!, "index.js")).resolve(source),
      );
    },
  };
  const graph: Plugin = {
    name: "graph",
    generateBundle() {
      for (const id of this.getModuleIds())
        importers.set(id, [...(this.getModuleInfo(id)?.importers ?? [])]);
    },
  };
  const result = await viteBuild({
    configFile: false,
    logLevel: "silent",
    plugins: [elsewhere, ...(options.plugins ?? []), graph],
    resolve: {
      alias: Object.entries(options.alias ?? {}).map(([find, replacement]) => ({
        find: new RegExp(`^${find.replace(/[/\\^$.*+?()[\]{}|]/g, "\\$&")}(?=/|$)`),
        replacement,
      })),
    },
    build: {
      write: false,
      minify: options.minify ?? true,
      sourcemap: "hidden",
      modulePreload: false,
      reportCompressedSize: false,
      rollupOptions: { input: entry, external: [...(options.external ?? [])] },
    },
  });
  const chunks = [result]
    .flat()
    .flatMap((built) => ("output" in built ? built.output : []))
    .flatMap((chunk) => (chunk.type === "chunk" ? [chunk] : []));
  const code = chunks.map((chunk) => chunk.code).join("");
  // a chunk that only names what is in another has no map
  const modules = chunks.flatMap((chunk) =>
    weigh(chunk.code, chunk.map ?? { mappings: "", sources: [] }),
  );
  return { code, modules, importers, ...sizeOf(code) };
};

const esbuild = async (entry: string, options: BundleOptions): Promise<Bundled> => {
  const result = await esbuildBuild({
    entryPoints: [entry],
    bundle: true,
    minify: options.minify ?? true,
    format: "esm",
    platform: "browser",
    write: false,
    metafile: true,
    logLevel: "silent",
    resolveExtensions: [".mjs", ".ts", ".js"],
    alias: { ...options.alias },
    external: [...(options.external ?? [])],
    plugins: Object.entries(options.resolveFrom ?? {}).map(([name, dir]) => ({
      name: `resolve-from-${name}`,
      setup(build) {
        const filter = new RegExp(`^${name.replace(/[/\\^$.*+?()[\]{}|]/g, "\\$&")}(/|$)`);
        build.onResolve({ filter }, (args) =>
          args.resolveDir.startsWith(dir)
            ? undefined
            : build.resolve(args.path, { kind: args.kind, resolveDir: dir }),
        );
      },
    })),
  });
  const code = result.outputFiles.map((file) => file.text).join("");
  const output = Object.values(result.metafile.outputs)[0]!;
  const modules = Object.entries(output.inputs).map(([id, info]) => ({
    // relative to the working directory, as esbuild writes them; a namespace of a plugin is kept
    id: id.includes(":") ? id : resolve(id),
    bytes: info.bytesInOutput,
  }));
  const absolute = (id: string) => (id.includes(":") ? id : resolve(id));
  const importers = new Map<string, Array<string>>();
  for (const [id, input] of Object.entries(result.metafile.inputs))
    for (const imported of input.imports)
      if (imported.original !== undefined || !imported.external) {
        const list = importers.get(absolute(imported.path)) ?? [];
        list.push(absolute(id));
        importers.set(absolute(imported.path), list);
      }
  return { code, modules, importers, metafile: result.metafile, ...sizeOf(code) };
};

export const bundle = (
  bundler: Bundler,
  entry: string,
  options: BundleOptions = {},
): Promise<Bundled> =>
  bundler === "rolldown" ? rolldown(entry, options) : esbuild(entry, options);

/** Which package a module of the output belongs to. */
export const packageOf = (id: string): string => {
  const path = id.replaceAll("\\", "/").replace(/^\0/, "");
  if (/\/packages\/walletconnect\/(dist|src)\//.test(path)) return "@ethect/walletconnect";
  if (/\/packages\/ui\/(dist|src)\//.test(path)) return "@ethect/ui";
  if (/\/packages\/core\/(dist|src)\//.test(path) || path.includes("@ethect/core"))
    return "@ethect/core";
  const match = /node_modules\/(?:\.bun\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/]+)/.exec(path);
  if (match !== null) return match[1]!;
  if (path.includes("/packages/bench/")) return "program";
  return "other";
};

/** The path of a module of `@ethect/core`, from its root: `src/transport/http.ts`, `dist/…`. */
export const corePath = (id: string): string =>
  id
    .replaceAll("\\", "/")
    .replace(/^.*\/packages\/core\//, "")
    .replace(/^.*@ethect\/core\//, "");
