// What a bundler keeps of a program. A test writes the program as text, with `entry("index")` for the
// package, and looks in what comes back for a mark: a message or a bytecode that one module alone has.
import { fileURLToPath } from "node:url";
import { build } from "vite-plus";
import { effectByModule, pureDefinitions } from "../../vite.config.ts";

/** A bundler runs in each test: it is given time, since the whole suite runs beside it. */
export const bundling = { timeout: 60_000, concurrent: true } as const;

/** An entry point of the package, as a program imports it. */
export const entry = (name: string) =>
  JSON.stringify(fileURLToPath(new URL(`../../src/${name}.ts`, import.meta.url)));

/** Where a module of a test is served from: a path in `src`, which the build marks as it marks the package. */
const served = (name: string) => `/virtual/src/${name}.ts`;

type Transform = (this: any, code: string, id: string) => unknown;

/** The plugin, with what it made of each module: a hundred programs here are of the same sources. */
const remembering = <P extends { readonly transform: Transform }>(plugin: P): P => {
  const made = new Map<string, { readonly code: string; readonly output: unknown }>();
  return {
    ...plugin,
    transform(this: unknown, code: string, id: string) {
      const before = made.get(id);
      if (before?.code === code) return before.output;
      const output = plugin.transform.call(this, code, id);
      made.set(id, { code, output });
      return output;
    },
  };
};
const plugins = [remembering(effectByModule), remembering(pureDefinitions)];

/**
 * What a bundler keeps of a program: the sources go through the marks the build puts on what
 * a module defines as it loads, so this is what an application gets of the built package.
 * `modules` are more modules of the package, by name, written for a test. `dev` is the flag Vite
 * sets for a page in development.
 */
export const bundled = async (
  program: string,
  {
    modules = {},
    external = true,
    dev = false,
  }: { modules?: Record<string, string>; external?: boolean; dev?: boolean } = {},
): Promise<string> => {
  const sources = new Map(Object.entries(modules).map(([name, code]) => [served(name), code]));
  const result = await build({
    configFile: false,
    logLevel: "silent",
    define: { "import.meta.env.DEV": JSON.stringify(dev) },
    plugins: [
      ...plugins,
      {
        name: "program",
        resolveId: (id) => (id === "program" ? "\0program" : id in modules ? served(id) : null),
        load: (id) => (id === "\0program" ? program : (sources.get(id) ?? null)),
      },
    ],
    build: {
      write: false,
      minify: false,
      modulePreload: false,
      rollupOptions: {
        input: "program",
        // Effect and the hashes are not bundled, and are taken for what their packages say
        // they are: without effects of their own when a program imports them.
        external: external ? [/^effect/, /^@noble/] : [],
        treeshake: { moduleSideEffects: "no-external" },
        // The comments of the sources are left out, for a program is not made of them: a mark is
        // looked for in code. A licence stays, as an application ships it.
        output: { comments: { legal: true, annotation: true, jsdoc: false } },
      },
    },
  });
  return [result]
    .flat()
    .flatMap((built) => ("output" in built ? built.output : []))
    .map((chunk) => ("code" in chunk ? chunk.code : ""))
    .join("");
};
