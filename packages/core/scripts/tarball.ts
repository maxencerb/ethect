/**
 * What the tarball of each package has to hold beside its code: what a coding agent reads, with no
 * network, for the version that is installed. `publish.ts` refuses a tarball that misses one, and
 * `apps/docs/scripts/check-packages.ts` reads them all on each pull request.
 */

/** The files that are in every package. The build writes those of `docs/`. */
const REQUIRED = [
  "package.json",
  "README.md",
  "LICENSE",
  "AGENTS.md",
  "CLAUDE.md",
  "dist/index.mjs",
  "dist/index.d.mts",
  "docs/README.md",
  "docs/api.md",
] as const;

/** What is missing from a tarball, given its files as `tar -tf` lists them: `package/README.md`. */
export const missingFrom = (listed: ReadonlyArray<string>): ReadonlyArray<string> => {
  const files = new Set(listed.map((file) => file.trim().replace(/^package\//, "")));
  const pages = [...files].filter((file) => /^docs\/.+\/.+\.md$/.test(file));
  return [
    ...REQUIRED.filter((file) => !files.has(file)),
    ...(pages.length === 0 ? ["the pages of docs/"] : []),
  ];
};
