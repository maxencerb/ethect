/**
 * The publish step of `.github/workflows/release.yml`, which changesets/action runs as its
 * script (`vp run changeset:publish`).
 *
 *   node packages/core/scripts/publish.ts          publishes, then tags
 *   node packages/core/scripts/publish.ts --plan   says whether there is something to do
 *
 * It is not `changeset publish`, and not `bun publish`:
 *
 * - `changeset publish` and `npm publish <folder>` would ship the `catalog:` ranges of
 *   `package.json` as they are written, and npm does not read them. `bun pm pack` writes the
 *   ranges they stand for into the manifest of the tarball.
 * - `bun publish` cannot do npm's trusted publishing (OIDC), so the upload is `npm publish` of
 *   that tarball. The job's `id-token: write` is the only credential: there is no token.
 *
 * So: `bun pm pack`, then `npm publish <tarball>`, then `changeset git-tag`. The tag is
 * reported through `CHANGESETS_OUTPUT`, which the action sets: it pushes the tag and creates
 * the GitHub release.
 *
 * Nothing is published at version `0.0.0`: it is the version of a package that was never
 * released, and the first release starts with a changeset.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The version of a package that was never released. */
const UNRELEASED = "0.0.0";
/** The first npm that publishes with OIDC. */
const NPM_WITH_OIDC = [11, 5, 1] as const;

const root = fileURLToPath(new URL("..", import.meta.url));
const workspace = join(root, "../..");

/** Runs a command and gives what it printed. A command that fails ends the script with its output. */
const run = (command: string, args: ReadonlyArray<string>, cwd: string): string => {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.error !== undefined || result.status !== 0) {
    const said = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    throw new Error(`${command} ${args.join(" ")} failed:\n${said}${result.error ?? ""}`);
  }
  return result.stdout;
};

const manifest: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
if (
  typeof manifest !== "object" ||
  manifest === null ||
  !("name" in manifest) ||
  !("version" in manifest) ||
  typeof manifest.name !== "string" ||
  typeof manifest.version !== "string"
) {
  throw new Error("packages/core/package.json: `name` and `version` have to be strings");
}
const { name, version } = manifest;
const tag = `${name}@${version}`;

/**
 * Where npm is run: a folder that is no project. Inside this one it refuses every command,
 * since `devEngines` of the root names bun (`EBADDEVENGINES`).
 */
const outside = mkdtempSync(join(tmpdir(), "ethect-npm-"));

/** Whether this version is on npm. A version that is not there makes `npm view` fail, or print nothing. */
const published = (): boolean => {
  const view = spawnSync("npm", ["view", tag, "version"], { cwd: outside, encoding: "utf8" });
  return view.status === 0 && view.stdout.trim() === version;
};

/** Whether the repository has the tag of this version. The checkout has to hold the tags. */
const tagged = (): boolean => run("git", ["tag", "--list", tag], workspace).trim() === tag;

/** What there is to do: nothing at `0.0.0`, and nothing for a version that is on npm and tagged. */
const plan = (): { readonly publish: boolean; readonly tag: boolean; readonly why: string } => {
  if (version === UNRELEASED) {
    const why = `${name} is at ${UNRELEASED}, the version of a package that was never released: nothing is published. The first release starts with a changeset (\`vp run changeset\`).`;
    return { publish: false, tag: false, why };
  }
  if (!published()) return { publish: true, tag: true, why: `${tag} is not on npm.` };
  if (!tagged()) return { publish: false, tag: true, why: `${tag} is on npm and has no tag.` };
  return { publish: false, tag: false, why: `${tag} is on npm and tagged: nothing to do.` };
};

const todo = plan();
console.log(todo.why);

if (process.argv.includes("--plan")) {
  // the workflow skips the checks and the publish step when there is nothing to do
  const output = process.env["GITHUB_OUTPUT"];
  if (output !== undefined) appendFileSync(output, `todo=${todo.publish || todo.tag}\n`);
  process.exit(0);
}

if (todo.publish) {
  const npm = run("npm", ["--version"], outside).trim();
  const [major = 0, minor = 0, patch = 0] = npm.split(".").map(Number);
  const [needMajor, needMinor, needPatch] = NPM_WITH_OIDC;
  const recent =
    major > needMajor ||
    (major === needMajor && (minor > needMinor || (minor === needMinor && patch >= needPatch)));
  if (!recent) {
    throw new Error(`npm ${npm} cannot publish with OIDC: it takes ${NPM_WITH_OIDC.join(".")}.`);
  }
  // `prepublishOnly` builds for `npm publish` of the folder, which is not what runs here
  if (!existsSync(join(root, "dist/index.mjs"))) {
    throw new Error("packages/core/dist is not built: run `vp run -r build` first.");
  }

  const destination = mkdtempSync(join(tmpdir(), "ethect-pack-"));
  run("bun", ["pm", "pack", "--destination", destination], root);
  const tarball = readdirSync(destination).find((file) => file.endsWith(".tgz"));
  if (tarball === undefined) throw new Error("bun pm pack wrote no tarball");
  const packed = run("tar", ["-xOf", join(destination, tarball), "package/package.json"], root);
  if (packed.includes("catalog:") || packed.includes("workspace:")) {
    throw new Error("the manifest of the tarball still holds a `catalog:` or `workspace:` range");
  }

  // A prerelease goes to the npm tag it names (0.1.0-alpha.0 to `alpha`), as changesets does
  // in its prerelease mode, and any other version to `latest`.
  const distTag = /-([a-z]+)/i.exec(version)?.[1] ?? "latest";
  // no `--provenance`: with trusted publishing npm attaches one by itself when the repository
  // is public, and a private repository gets none
  const upload = ["publish", join(destination, tarball), "--access", "public", "--tag", distTag];
  run("npm", upload, outside);
  console.log(`Published ${tag} with the npm tag ${distTag}.`);
}

if (todo.tag) {
  // creates the tag here and reports it through CHANGESETS_OUTPUT: the action pushes it
  const changeset = join(
    dirname(createRequire(import.meta.url).resolve("@changesets/cli/package.json")),
    "bin.js",
  );
  process.stdout.write(run(process.execPath, [changeset, "git-tag"], workspace));
}
