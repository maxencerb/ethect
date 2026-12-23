/**
 * Converts the pages of the Astro site (`apps/docs/src/content/docs/**\/*.mdx`) to the Markdown
 * of this site (`content/**\/*.md`). A one-off: once the new site replaces the old one, its
 * Markdown is the source, and this script goes.
 *
 *     bun scripts/convert-mdx.ts
 *
 * The landing page (`index.mdx`) is not converted: it is a component here, `pages/Home.ts`.
 */
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Path } from "effect";

import { convert } from "./mdx/convert.ts";

const program = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const here = path.dirname(yield* path.fromFileUrl(new URL(import.meta.url)));
  const from = path.join(here, "../../docs/src/content/docs");
  const to = path.join(here, "../content");

  const files = (yield* fs.readDirectory(from, { recursive: true })).filter(
    (file) => file.endsWith(".mdx") && file !== "index.mdx",
  );
  yield* Effect.forEach(
    files,
    (file) =>
      Effect.gen(function* () {
        const markdown = yield* convert(yield* fs.readFileString(path.join(from, file)));
        const target = path.join(to, file.replace(/\.mdx$/, ".md"));
        yield* fs.makeDirectory(path.dirname(target), { recursive: true });
        yield* fs.writeFileString(target, markdown);
      }).pipe(Effect.mapError((error) => ({ file, error }))),
    { concurrency: 16 },
  );
  yield* Console.log(`${files.length} pages converted`);
});

program.pipe(Effect.provide(BunServices.layer), BunRuntime.runMain);
