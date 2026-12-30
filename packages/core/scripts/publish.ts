/**
 * The publish step of `.github/workflows/release.yml`, which changesets/action runs as its
 * script.
 *
 *   node packages/core/scripts/publish.ts             publishes, then tags. In GitHub's Actions alone
 *   node packages/core/scripts/publish.ts --plan      says whether there is something to do
 *   node packages/core/scripts/publish.ts --dry-run   `npm publish --dry-run`: no upload, no tag
 *
 * It is not `changeset publish`, and not `bun publish`:
 *
 * - `changeset publish` and `npm publish <folder>` would ship the `catalog:` ranges of
 *   `package.json` as they are written, and npm does not read them. `bun pm pack` writes the
 *   ranges they stand for into the manifest of the tarball.
 * - `bun publish` cannot do npm's trusted publishing (OIDC), so the upload is `npm publish` of
 *   that tarball. The job's `id-token: write` is the only credential: there is no token.
 *
 * So, for each package: `bun pm pack`, then `npm publish <tarball>`. Then `changeset git-tag`,
 * once for all of them. The tags are reported through `CHANGESETS_OUTPUT`, which the action
 * sets: it pushes them and creates the GitHub releases.
 *
 * The text of a release is what the action then reads in the `CHANGELOG.md` of the checkout, and
 * GitHub refuses a long one. So the last step cuts it there: see `release-notes.ts`. The tarball
 * on npm has the whole file.
 *
 * Nothing is published at version `0.0.0`: it is the version of a package that was never
 * released, and the first release starts with a changeset.
 *
 * npm takes a trusted publisher only for a package it has. The first version of a new package
 * is published by hand, and the workflow of that version then finds it there and tags it.
 */
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { modeOf } from "./publish-mode.ts";
import { cutEntry } from "./release-notes.ts";
import { missingFrom } from "./tarball.ts";

// Before anything else: a run that is not to publish does not get as far as npm.
const mode = modeOf(process.argv.slice(2), process.env);
if (typeof mode !== "string") {
  console.error(mode.refused);
  process.exit(1);
}

/** The version of a package that was never released. */
const UNRELEASED = "0.0.0";
/** The first npm that publishes with OIDC. */
const NPM_WITH_OIDC = [11, 5, 1] as const;

/** Where the tags are pushed. */
const REPOSITORY = "https://github.com/maxencerb/ethect";

const workspace = fileURLToPath(new URL("../../..", import.meta.url));

/** The packages that are published, in the order they are: a package after those it needs. */
const PACKAGES = ["packages/core", "packages/walletconnect", "packages/ui"].map((folder) =>
  join(workspace, folder),
);

/** Runs a command and gives what it printed. A command that fails ends the script with its output. */
const run = (command: string, args: ReadonlyArray<string>, cwd: string): string => {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (result.error !== undefined || result.status !== 0) {
    const said = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
    throw new Error(`${command} ${args.join(" ")} failed:\n${said}${result.error ?? ""}`);
  }
  return result.stdout;
};

/** A version of a package, as its `package.json` has it. */
interface Release {
  /** Where the package is. */
  readonly root: string;
  readonly name: string;
  readonly version: string;
  readonly tag: string;
}

const releaseOf = (root: string): Release => {
  const manifest: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (
    typeof manifest !== "object" ||
    manifest === null ||
    !("name" in manifest) ||
    !("version" in manifest) ||
    typeof manifest.name !== "string" ||
    typeof manifest.version !== "string"
  ) {
    throw new Error(`${root}/package.json: \`name\` and \`version\` have to be strings`);
  }
  const { name, version } = manifest;
  return { root, name, version, tag: `${name}@${version}` };
};

/** A folder of its own, removed when the script ends, whatever ends it. */
const temporary = (name: string): string => {
  const folder = mkdtempSync(join(tmpdir(), `ethect-${name}-`));
  process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
  return folder;
};

/**
 * Where npm is run: a folder that is no project. Inside this one it refuses every command,
 * since `devEngines` of the root names bun (`EBADDEVENGINES`).
 */
const outside = temporary("npm");

/** Whether this version is on npm. A version that is not there makes `npm view` fail, or print nothing. */
const published = ({ tag, version }: Release): boolean => {
  const view = spawnSync("npm", ["view", tag, "version"], { cwd: outside, encoding: "utf8" });
  return view.status === 0 && view.stdout.trim() === version;
};

/** Whether the repository has the tag of this version. The checkout has to hold the tags. */
const tagged = ({ tag }: Release): boolean =>
  run("git", ["tag", "--list", tag], workspace).trim() === tag;

interface Plan {
  readonly release: Release;
  readonly publish: boolean;
  readonly tag: boolean;
  readonly why: string;
}

/** What there is to do: nothing at `0.0.0`, and nothing for a version that is on npm and tagged. */
const planOf = (release: Release): Plan => {
  const { name, tag, version } = release;
  if (version === UNRELEASED) {
    const why = `${name} is at ${UNRELEASED}, the version of a package that was never released: nothing is published. The first release starts with a changeset (\`vp run changeset\`).`;
    return { release, publish: false, tag: false, why };
  }
  if (!published(release)) {
    return { release, publish: true, tag: true, why: `${tag} is not on npm.` };
  }
  if (!tagged(release)) {
    return { release, publish: false, tag: true, why: `${tag} is on npm and has no tag.` };
  }
  return {
    release,
    publish: false,
    tag: false,
    why: `${tag} is on npm and tagged: nothing to do.`,
  };
};

const plans = PACKAGES.map((root) => planOf(releaseOf(root)));
for (const { why } of plans) console.log(why);

if (mode === "plan") {
  // the workflow skips the checks and the publish step when there is nothing to do
  const todo = plans.some(({ publish, tag }) => publish || tag);
  const output = process.env["GITHUB_OUTPUT"];
  if (output !== undefined) appendFileSync(output, `todo=${todo}\n`);
  process.exit(0);
}

const publish = ({ root, tag, version }: Release): void => {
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
    throw new Error(`${root}/dist is not built: run \`vp run -r build\` first.`);
  }

  const destination = temporary("pack");
  run("bun", ["pm", "pack", "--destination", destination], root);
  const tarball = readdirSync(destination).find((file) => file.endsWith(".tgz"));
  if (tarball === undefined) throw new Error("bun pm pack wrote no tarball");
  const packed = run("tar", ["-xOf", join(destination, tarball), "package/package.json"], root);
  if (packed.includes("catalog:") || packed.includes("workspace:")) {
    throw new Error("the manifest of the tarball still holds a `catalog:` or `workspace:` range");
  }
  const missing = missingFrom(
    run("tar", ["-tf", join(destination, tarball)], root)
      .trim()
      .split("\n"),
  );
  if (missing.length > 0) {
    throw new Error(`the tarball of ${tag} misses ${missing.join(", ")}: run its \`build\` again.`);
  }

  // A prerelease goes to the npm tag it names (0.1.0-alpha.0 to `alpha`), as changesets does
  // in its prerelease mode, and any other version to `latest`.
  const distTag = /-([a-z]+)/i.exec(version)?.[1] ?? "latest";
  // no `--provenance`: with trusted publishing npm attaches one by itself when the repository
  // is public, and a private repository gets none
  const upload = ["publish", join(destination, tarball), "--access", "public", "--tag", distTag];
  if (mode === "dry-run") {
    run("npm", [...upload, "--dry-run"], outside);
    console.log(`${tag} would be published with the npm tag ${distTag}. Nothing was uploaded.`);
    return;
  }
  run("npm", upload, outside);
  console.log(`Published ${tag} with the npm tag ${distTag}.`);
};

// A package that is not published stops the script before anything is tagged: run again, it
// goes on from there.
for (const plan of plans) if (plan.publish) publish(plan.release);

if (mode === "publish" && plans.some(({ tag }) => tag)) {
  // creates the tags here and reports them through CHANGESETS_OUTPUT: the action pushes them
  const changeset = join(
    dirname(createRequire(import.meta.url).resolve("@changesets/cli/package.json")),
    "bin.js",
  );
  process.stdout.write(run(process.execPath, [changeset, "git-tag"], workspace));

  // the action reads these files next, for the text of each GitHub release
  for (const { release, tag } of plans) {
    const file = join(release.root, "CHANGELOG.md");
    if (!tag || !existsSync(file)) continue;
    const path = relative(workspace, file);
    const link = `${REPOSITORY}/blob/${encodeURIComponent(release.tag)}/${path}`;
    const changelog = readFileSync(file, "utf8");
    const cut = cutEntry(changelog, { version: release.version, link });
    if (cut === changelog) continue;
    writeFileSync(file, cut);
    console.log(`The text of the release of ${release.tag} is cut: GitHub takes no longer one.`);
  }
}
