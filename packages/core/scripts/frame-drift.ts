/**
 * The weekly check of the text `@ethect/core/experimental` follows
 * (`.github/workflows/frames.yml`).
 *
 *   node packages/core/scripts/frame-drift.ts
 *
 * EIP-8141 is a draft, and `FrameTx.spec` names the commit of it the code was written from. This
 * fetches the file at that commit and as it is now. When they differ, the check fails with the
 * commits in between, each with its link.
 *
 * `GITHUB_TOKEN`, when set, is sent to the GitHub API, for the list of the commits.
 */
import { appendFileSync } from "node:fs";
import { spec } from "../src/experimental/frames/protocol.ts";

const REPO = "ethereum/EIPs";
const PATH = `EIPS/eip-${spec.eip}.md`;

const text = async (ref: string): Promise<string> => {
  const response = await fetch(`https://raw.githubusercontent.com/${REPO}/${ref}/${PATH}`);
  if (!response.ok) throw new Error(`${PATH} at ${ref}: ${response.status}`);
  return response.text();
};

interface Commit {
  readonly sha: string;
  readonly html_url: string;
  readonly commit: {
    readonly message: string;
    readonly committer: { readonly date: string };
  };
}

/** The same, or why they could not be read: that the text changed is said all the same. */
const listed = async (): Promise<ReadonlyArray<string>> => {
  try {
    return (await since()).map(
      ({ html_url, commit }) =>
        `- ${commit.committer.date.slice(0, 10)} [${commit.message.split("\n")[0]}](${html_url})`,
    );
  } catch (error) {
    const link = `https://github.com/${REPO}/commits/master/${PATH}`;
    return [`The commits could not be listed (${String(error)}): see ${link}`];
  }
};

/** The commits that changed the file since the one the code follows, the latest first. */
const since = async (): Promise<ReadonlyArray<Commit>> => {
  const token = process.env["GITHUB_TOKEN"];
  const url = `https://api.github.com/repos/${REPO}/commits?path=${PATH}&since=${spec.date}T00:00:00Z&per_page=100`;
  const response = await fetch(url, {
    headers: {
      accept: "application/vnd.github+json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!response.ok) throw new Error(`GitHub API: ${response.status} ${response.statusText}`);
  const commits = (await response.json()) as ReadonlyArray<Commit>;
  const followed = commits.findIndex(({ sha }) => sha === spec.commit);
  return followed === -1 ? commits : commits.slice(0, followed);
};

const [followed, latest] = await Promise.all([text(spec.commit), text("master")]);
const same = followed === latest;
const lines = same
  ? [`The text is still the one of ${spec.commit.slice(0, 8)}.`]
  : [
      `The text is no longer the one of \`${spec.commit}\` (${spec.date}). Read what changed, then`,
      "change `packages/core/src/experimental/frames/protocol.ts`, the vectors in",
      "`packages/core/test/experimental/fixtures/vectors.json` and the pages that quote numbers.",
      "",
      ...(await listed()),
    ];

const summary = [`## EIP-${spec.eip}, the text of frame transactions`, "", ...lines, ""].join("\n");
console.log(summary);
const file = process.env["GITHUB_STEP_SUMMARY"];
if (file) appendFileSync(file, summary);
if (!same) process.exitCode = 1;
