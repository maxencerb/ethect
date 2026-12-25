/**
 * The nightly drift check of `TestWallet.profiles`: the job `drift` of `.github/workflows/night.yml`.
 *
 *   node packages/core/scripts/wallet-drift.ts
 *
 * Each profile cites the files its behaviour was read in, at the commit of a release. This
 * fetches each of those files again at the wallet's latest release and compares: a file that
 * differs, or is gone, fails the check, with a summary of what to read again. For each lines
 * cited, it says whether they are still there word for word, and where.
 *
 * `GITHUB_TOKEN`, when set, is sent to the GitHub API (the latest releases and tags). Without
 * it, the few requests this makes fit in the limit GitHub gives anyone.
 */
import { appendFileSync } from "node:fs";
import { profiles } from "../src/testing/profiles.ts";

/** A line range of a file, at a commit. */
interface Citation {
  readonly repo: string;
  readonly commit: string;
  readonly path: string;
  readonly from: number;
  readonly to: number;
}

const read = (url: string): Citation => {
  const match =
    /^https:\/\/github\.com\/([^/]+\/[^/]+)\/blob\/([0-9a-f]{40})\/([^#]+)#L(\d+)(?:-L(\d+))?$/.exec(
      url,
    );
  if (match === null) throw new Error(`not a permalink with lines: ${url}`);
  const [, repo, commit, path, from, to] = match as unknown as [
    string,
    string,
    string,
    string,
    string,
    string?,
  ];
  return { repo, commit, path, from: Number(from), to: Number(to ?? from) };
};

const api = async (path: string): Promise<unknown> => {
  const token = process.env["GITHUB_TOKEN"];
  const response = await fetch(`https://api.github.com/${path}`, {
    headers: {
      accept: "application/vnd.github+json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok)
    throw new Error(`GitHub API ${path}: ${response.status} ${response.statusText}`);
  return response.json();
};

/** The file at a ref, or `undefined` when there is no such file there. */
const raw = async (repo: string, ref: string, path: string): Promise<string | undefined> => {
  const response = await fetch(`https://raw.githubusercontent.com/${repo}/${ref}/${path}`);
  if (response.status === 404) return undefined;
  if (!response.ok) throw new Error(`${repo}@${ref}/${path}: ${response.status}`);
  return response.text();
};

/** A ref a file is compared at: the tag, as people know it, and the commit the file is read at. */
interface Release {
  readonly name: string;
  readonly ref: string;
}

const latestRelease = async (repo: string): Promise<Release> => {
  const { tag_name } = (await api(`repos/${repo}/releases/latest`)) as { tag_name: string };
  return { name: tag_name, ref: tag_name };
};

/** Numbers of a version, compared one by one. Pre-releases are not releases. */
const version = (tag: string) => {
  const match = /@(\d+)\.(\d+)\.(\d+)$/.exec(tag);
  return match === null ? undefined : match.slice(1).map(Number);
};
const newer = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) => {
  for (const [i, n] of a.entries()) if (n !== b[i]) return n > b[i]!;
  return false;
};

/** How the latest release of each repository is found, from the path of a file. */
const releases: Record<string, (path: string) => Promise<Release>> = {
  "AmbireTech/extension": () => latestRelease("AmbireTech/extension"),
  // a submodule of the extension: the commit its latest release builds with
  "AmbireTech/ambire-common": async () => {
    const extension = await latestRelease("AmbireTech/extension");
    const { sha } = (await api(
      `repos/AmbireTech/extension/contents/src/ambire-common?ref=${extension.ref}`,
    )) as { sha: string };
    return { name: `the commit of extension ${extension.name}`, ref: sha };
  },
  // one tag per package: `@metamask/<package>@x.y.z`
  "MetaMask/core": async (path) => {
    const name = /^packages\/([^/]+)\//.exec(path)?.[1];
    if (name === undefined) throw new Error(`MetaMask/core: no package in ${path}`);
    const tags = (await api(
      `repos/MetaMask/core/git/matching-refs/tags/@metamask/${name}@`,
    )) as ReadonlyArray<{ ref: string }>;
    let latest: { tag: string; numbers: ReadonlyArray<number> } | undefined;
    for (const { ref } of tags) {
      const tag = ref.slice("refs/tags/".length);
      const numbers = version(tag);
      if (numbers !== undefined && (latest === undefined || newer(numbers, latest.numbers))) {
        latest = { tag, numbers };
      }
    }
    if (latest === undefined) throw new Error(`MetaMask/core: no tag for @metamask/${name}`);
    return { name: latest.tag, ref: latest.tag };
  },
  "MetaMask/metamask-extension": () => latestRelease("MetaMask/metamask-extension"),
  "rainbow-me/browser-extension": () => latestRelease("rainbow-me/browser-extension"),
  "rainbow-me/provider": () => latestRelease("rainbow-me/provider"),
  "RabbyHub/Rabby": () => latestRelease("RabbyHub/Rabby"),
  // the monorepo releases the web app, and tags its mobile app apart
  "safe-global/safe-wallet-monorepo": () => latestRelease("safe-global/safe-wallet-monorepo"),
};

/** Where the lines are in `file`, word for word, or `undefined`. */
const find = (lines: ReadonlyArray<string>, file: string) => {
  const all = file.split("\n");
  for (let start = 0; start + lines.length <= all.length; start++) {
    if (lines.every((line, i) => all[start + i] === line)) return start + 1;
  }
  return undefined;
};

const report: Array<string> = [];
let drifted = 0;

for (const [wallet, profile] of Object.entries(profiles)) {
  // one entry per file, with the lines cited in it
  const files = new Map<string, Array<Citation>>();
  for (const citation of profile.sources.map(read)) {
    const key = `${citation.repo}/${citation.commit}/${citation.path}`;
    files.set(key, [...(files.get(key) ?? []), citation]);
  }
  const lines: Array<string> = [];
  for (const citations of files.values()) {
    const { repo, commit, path } = citations[0]!;
    const resolve = releases[repo];
    if (resolve === undefined) throw new Error(`no way to find the latest release of ${repo}`);
    const release = await resolve(path);
    const [cited, latest] = await Promise.all([
      raw(repo, commit, path),
      raw(repo, release.ref, path),
    ]);
    if (cited === undefined)
      throw new Error(`${repo}@${commit}/${path}: not found at the cited commit`);
    const where = `[\`${repo.split("/")[1]}/${path}\`](https://github.com/${repo}/blob/${release.ref}/${path}) at ${release.name}`;
    if (latest === cited) continue;
    drifted++;
    if (latest === undefined) {
      lines.push(`- ${where}: gone`);
      continue;
    }
    lines.push(
      `- ${where}: changed ([compare](https://github.com/${repo}/compare/${commit}...${release.ref}))`,
    );
    const before = cited.split("\n");
    for (const { from, to } of citations) {
      const at = find(before.slice(from - 1, to), latest);
      const range = from === to ? `L${from}` : `L${from}-L${to}`;
      lines.push(
        at === undefined
          ? `  - ${range}: changed`
          : `  - ${range}: the same${at === from ? "" : `, now at L${at}-L${at + to - from}`}`,
      );
    }
  }
  report.push(
    lines.length === 0
      ? `- **${wallet}** (${profile.release}): every file the same`
      : [`- **${wallet}** (${profile.release}):`, ...lines.map((line) => `  ${line}`)].join("\n"),
  );
}

const summary = [
  "## Wallet profiles against the latest releases",
  "",
  drifted === 0
    ? "Every file a profile cites is the same at the latest release of its wallet."
    : `${drifted} file(s) differ from the commit their profile cites. Read them again, update \`packages/core/src/testing/quirks.ts\` if the behaviour changed, then the links and releases in \`packages/core/src/testing/profiles.ts\`.`,
  "",
  ...report,
  "",
].join("\n");

console.log(summary);
const file = process.env["GITHUB_STEP_SUMMARY"];
if (file) appendFileSync(file, summary);
if (drifted > 0) process.exitCode = 1;
