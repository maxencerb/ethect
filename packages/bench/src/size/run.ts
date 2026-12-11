/**
 * The size suite: bundles every program of `programs/` with rolldown and esbuild, minified,
 * and prints raw, gzip -9 and brotli -11 bytes, with how much of each bundle each package is.
 * Writes `results/size.json`.
 *
 *   vpx src/size/run.ts                       every program, both bundlers
 *   vpx src/size/run.ts --only=ens,sign       some programs
 *   vpx src/size/run.ts --bundler=rolldown    one bundler
 *   vpx src/size/run.ts --markdown            the tables as Markdown
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bundle, packageOf, type Bundler, type Size } from "./bundle.ts";
import { args, here, libraries, programs, type Library } from "./programs.ts";

export interface Row extends Size {
  readonly program: string;
  readonly library: Library;
  readonly bundler: Bundler;
  /**
   * Bytes per package. esbuild: exact bytes of the minified output. rolldown: its rendered
   * bytes before minification, scaled to the minified size: a share, not a measure.
   */
  readonly packages: Readonly<Record<string, number>>;
}

const options = args();
const only = options.list("only");
const bundlers = (options.list("bundler") ?? ["rolldown", "esbuild"]) as ReadonlyArray<Bundler>;
const markdown = options.get("markdown") !== undefined;

const kB = (bytes: number) => (bytes / 1000).toFixed(1);

const rows: Array<Row> = [];
for (const program of programs()) {
  if (only !== undefined && !only.includes(program.name)) continue;
  for (const bundler of bundlers) {
    const result = await bundle(bundler, program.file);
    const total = result.modules.reduce((sum, module) => sum + module.bytes, 0) || 1;
    const scale = bundler === "esbuild" ? 1 : result.min / total;
    const packages: Record<string, number> = {};
    for (const module of result.modules) {
      const name = packageOf(module.id);
      packages[name] = (packages[name] ?? 0) + module.bytes * scale;
    }
    for (const name of Object.keys(packages)) packages[name] = Math.round(packages[name]!);
    rows.push({
      program: program.name,
      library: program.library,
      bundler,
      min: result.min,
      gzip: result.gzip,
      brotli: result.brotli,
      packages,
    });
    process.stderr.write(".");
  }
}
process.stderr.write("\n");

const results = join(here, "..", "..", "results");
mkdirSync(results, { recursive: true });
writeFileSync(
  join(results, "size.json"),
  `${JSON.stringify(
    {
      measured: new Date().toISOString(),
      note: "bytes; min = minified, gzip = level 9, brotli = quality 11; packages: esbuild exact, rolldown a share scaled from pre-minification bytes",
      rows,
    },
    null,
    2,
  )}\n`,
);

// ---------- the tables

const find = (program: string, library: Library, bundler: Bundler) =>
  rows.find((row) => row.program === program && row.library === library && row.bundler === bundler);

const table = (header: ReadonlyArray<string>, lines: ReadonlyArray<ReadonlyArray<string>>) => {
  if (markdown) {
    return [
      `| ${header.join(" | ")} |`,
      `| ${header.map((_, index) => (index < 2 ? "---" : "---:")).join(" | ")} |`,
      ...lines.map((line) => `| ${line.join(" | ")} |`),
    ].join("\n");
  }
  const widths = header.map((title, index) =>
    Math.max(title.length, ...lines.map((line) => line[index]!.length)),
  );
  const pad = (line: ReadonlyArray<string>) =>
    line
      .map((cell, index) =>
        index < 2 ? cell.padEnd(widths[index]!) : cell.padStart(widths[index]!),
      )
      .join("  ");
  return [pad(header), widths.map((width) => "-".repeat(width)).join("  "), ...lines.map(pad)].join(
    "\n",
  );
};

const names = [...new Set(rows.map((row) => row.program))];
const known = [...new Set([...libraries, ...rows.map((row) => row.library)])];
const sizeLines = names.flatMap((program) =>
  known.flatMap((library) => {
    const cells = bundlers.flatMap((bundler) => {
      const row = find(program, library, bundler);
      return row === undefined ? [] : [kB(row.min), kB(row.gzip), kB(row.brotli)];
    });
    return cells.length === 0 ? [] : [[program, library, ...cells]];
  }),
);
console.log(`\nSize, kB (1 kB = 1000 bytes)\n`);
console.log(
  table(
    ["program", "library", ...bundlers.flatMap((bundler) => [`${bundler} min`, "gzip", "brotli"])],
    sizeLines,
  ),
);

// What ethect adds to Effect: each program next to the Effect-alone request, and by package.
// A variant is compared with the Effect-alone request written the same way: `ethect-subpaths`
// with `effect-subpaths`, the others with `effect`.
const baseline = (library: Library, bundler: Bundler) =>
  find("effect-http", `effect${library.slice("ethect".length)}`, bundler) ??
  find("effect-http", "effect", bundler);
const shareLines = names.flatMap((program) =>
  known
    .filter((library) => library.startsWith("ethect"))
    .flatMap((library) => {
      const cells = bundlers.flatMap((bundler) => {
        const row = find(program, library, bundler);
        if (row === undefined) return [];
        const base = baseline(library, bundler);
        return [
          kB(row.min),
          base === undefined ? "?" : kB(row.min - base.min),
          base === undefined ? "?" : kB(row.gzip - base.gzip),
          kB(row.packages["effect"] ?? 0),
          kB(row.packages["@ethect/core"] ?? 0),
          kB((row.packages["@noble/hashes"] ?? 0) + (row.packages["@noble/curves"] ?? 0)),
        ];
      });
      return cells.length === 0 ? [] : [[program, library, ...cells]];
    }),
);
console.log(
  `\nethect on top of Effect, kB: the program, minus the Effect-alone request (min, gzip), then by package (min)\n`,
);
console.log(
  table(
    [
      "program",
      "library",
      ...bundlers.flatMap((bundler) => [
        `${bundler} min`,
        "- effect-http",
        "gzip",
        "effect",
        "@ethect/core",
        "@noble",
      ]),
    ],
    shareLines,
  ),
);
