/**
 * The nightly drift check of `TestWallet.profiles`: the job `drift` of `.github/workflows/night.yml`.
 *
 *   node packages/core/scripts/wallet-drift.ts
 *
 * Each profile cites the files its behaviour was read in, at the commit of a release. This
 * fetches each of those files again at the wallet's latest release and compares: a file that
 * differs, or is gone, fails the check, with a summary of what to read again. For each lines
 * cited, it says whether they are still there word for word, and where. A package or a
 * submodule of a wallet is read at the version the wallet's latest release is built with.
 *
 * `GITHUB_TOKEN`, when set, is sent to the GitHub API (the latest releases and tags). Without
 * it, the few requests this makes fit in the limit GitHub gives anyone.
 */
import { appendFileSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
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

/** Asks five times, over 15 seconds: a server of GitHub that is away for a moment is no change of a wallet. */
const get = async (url: string, init?: RequestInit, left = 4): Promise<Response> => {
  const response = await fetch(url, init).catch((error: unknown) => {
    if (left === 0) throw error;
  });
  const away = response === undefined || response.status >= 500 || response.status === 429;
  if (!away || left === 0) return response!;
  await setTimeout(1000 * 2 ** (4 - left));
  return get(url, init, left - 1);
};

const api = async (path: string): Promise<unknown> => {
  const token = process.env["GITHUB_TOKEN"];
  const response = await get(`https://api.github.com/${path}`, {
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
  const response = await get(`https://raw.githubusercontent.com/${repo}/${ref}/${path}`);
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

const once = <A>(load: () => Promise<A>) => {
  let value: Promise<A> | undefined;
  return () => (value ??= load());
};

/** What the latest release of the MetaMask extension is built from. */
const extension = once(async () => {
  const release = await latestRelease("MetaMask/metamask-extension");
  const [manifest, lock] = await Promise.all(
    ["package.json", "yarn.lock"].map(async (path) => {
      const file = await raw("MetaMask/metamask-extension", release.ref, path);
      if (file === undefined) throw new Error(`MetaMask extension ${release.name}: no ${path}`);
      return file;
    }),
  );
  const { dependencies, resolutions } = JSON.parse(manifest!) as {
    readonly dependencies: Record<string, string>;
    readonly resolutions?: Record<string, string>;
  };
  return { release, ranges: { ...dependencies, ...resolutions }, lock: lock!.split("\n") };
});

/**
 * The version of a package of MetaMask/core that the extension ships, as its lockfile says.
 * A package is released weeks before the wallet that people run is built with it.
 */
const shipped = async (name: string): Promise<Release> => {
  const { release, ranges, lock } = await extension();
  const pkg = `@metamask/${name}`;
  // the entry of the range: `"<pkg>@npm:<range>, …":`, then `  version: x.y.z`
  const entry = lock.findIndex(
    (line) =>
      line.startsWith('"') && line.slice(1, -2).split(", ").includes(`${pkg}@npm:${ranges[pkg]}`),
  );
  const version = /^ {2}version: (\d+\.\d+\.\d+)$/.exec(lock[entry + 1] ?? "")?.[1];
  // a patched or a preview build is not the code of a tag: somebody has to look
  if (
    entry < 0 ||
    version === undefined ||
    lock.some((line) => line.startsWith(`"${pkg}@patch:`))
  ) {
    throw new Error(`MetaMask extension ${release.name}: no released ${pkg} in its lockfile`);
  }
  const tag = `${pkg}@${version}`;
  return { name: `${tag}, in extension ${release.name}`, ref: tag };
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
  // one tag per package, `@metamask/<package>@x.y.z`: the one the extension's release builds with
  "MetaMask/core": async (path) => {
    const name = /^packages\/([^/]+)\//.exec(path)?.[1];
    if (name === undefined) throw new Error(`MetaMask/core: no package in ${path}`);
    return shipped(name);
  },
  "MetaMask/metamask-extension": () => latestRelease("MetaMask/metamask-extension"),
  // its releases on GitHub stop at 1.6.11, and the Chrome Web Store has a later one
  "rainbow-me/browser-extension": async () => ({ name: "master", ref: "master" }),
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
    : `${drifted} file(s) differ from the commit their profile cites. Read them again, update the file of the wallet in \`packages/core/src/testing/quirks/\` if the behaviour changed, then the links and releases in \`packages/core/src/testing/profiles.ts\`.`,
  "",
  ...report,
  "",
].join("\n");

console.log(summary);
const file = process.env["GITHUB_STEP_SUMMARY"];
if (file) appendFileSync(file, summary);
if (drifted > 0) process.exitCode = 1;
