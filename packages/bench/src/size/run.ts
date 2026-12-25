/**
 * Bundles every program of `programs/` with rolldown, for a browser, tree-shaken and minified: bytes,
 * gzip -9, and how much of it each package is.
 *
 *   vpx src/size/run.ts [--only=send,name] [--bundler=esbuild]
 */
import { bundle, packageOf, type Bundler, type Size } from "./bundle.ts";
import { args, type Job, type Library, programs } from "./programs.ts";

export interface Row extends Size {
  readonly job: Job;
  readonly library: Library;
  /** Bytes per package, minified. */
  readonly packages: Readonly<Record<string, number>>;
}

const row = async (bundler: Bundler, job: Job, library: Library, file: string): Promise<Row> => {
  const {
    code: _code,
    importers: _importers,
    metafile: _metafile,
    ...it
  } = await bundle(bundler, file);
  const packages: Record<string, number> = {};
  for (const { id, bytes } of it.modules)
    packages[packageOf(id)] = (packages[packageOf(id)] ?? 0) + bytes;
  return { job, library, min: it.min, gzip: it.gzip, brotli: it.brotli, packages };
};

export const sizes = async (
  options: { readonly only?: ReadonlyArray<string>; readonly bundler?: Bundler } = {},
): Promise<ReadonlyArray<Row>> => {
  const wanted = programs().filter(({ job }) => options.only?.includes(job) ?? true);
  const rows: Array<Row> = [];
  // eight at a time
  for (let at = 0; at < wanted.length; at += 8)
    rows.push(
      ...(await Promise.all(
        wanted
          .slice(at, at + 8)
          .map(({ job, library, file }) => row(options.bundler ?? "rolldown", job, library, file)),
      )),
    );
  return rows;
};

if (process.argv[1]?.endsWith("size/run.ts")) {
  const options = args();
  const only = options.list("only");
  const bundler = (options.get("bundler") ?? "rolldown") as Bundler;
  const rows = await sizes({ bundler, ...(only !== undefined && { only }) });
  for (const { job, library, min, gzip } of rows)
    console.log(
      `${job.padEnd(18)} ${library.padEnd(13)} ${(min / 1000).toFixed(1).padStart(7)} kB  ${(gzip / 1000).toFixed(1).padStart(6)} kB gzipped`,
    );
}
