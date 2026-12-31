import { afterEach, assert, describe, it, vi } from "@effect/vitest";
import lines from "../scripts/changelog.ts";
import { cutEntry, RELEASE_LIMIT } from "../scripts/release-notes.ts";

const link = "https://github.com/example/repo/blob/v2/CHANGELOG.md";
const notice = `**The list goes on:** [the whole changelog of 2.0.0](${link}).`;

/** A change as `@changesets/changelog-github` writes it: its links, then its text, indented. */
const change = (number: number, ...more: ReadonlyArray<string>): string =>
  [
    `- [#${number}](https://github.com/example/repo/pull/${number}) Thanks! - Change ${number}.`,
    ...more.map((line) => (line === "" ? "" : `  ${line}`)),
  ].join("\n");

const older = `## 1.0.0\n\n### Major Changes\n\n${change(1, "", "x".repeat(2_000))}\n`;
const changelogOf = (entry: string): string => `# a-package\n\n## 2.0.0\n\n${entry}\n\n${older}`;
/** The text of the release: what the action reads between two versions. */
const entryOf = (changelog: string): string =>
  changelog.slice(changelog.indexOf("## 2.0.0") + "## 2.0.0".length, changelog.indexOf("## 1.0.0"));

const cut = (entry: string, limit: number): string => {
  const result = cutEntry(changelogOf(entry), { version: "2.0.0", link, limit });
  assert.isTrue(result.startsWith("# a-package\n\n## 2.0.0\n"));
  assert.isTrue(result.endsWith(`\n\n${older}`), "the versions before are as they were");
  assert.isAtMost(entryOf(result).trim().length, limit);
  return entryOf(result).trim();
};

describe("the text of a GitHub release", () => {
  const entry = `### Minor Changes\n\n${change(5, "", "Five.")}\n\n${change(4, "", "Four.")}\n\n### Patch Changes\n\n${change(3, "", "Three. ".repeat(30))}`;

  it("leaves an entry that fits as it is, however long the versions before are", () => {
    const changelog = changelogOf(entry);
    assert.strictEqual(cutEntry(changelog, { version: "2.0.0", link }), changelog);
    assert.strictEqual(cutEntry(changelog, { version: "2.0.0", link, limit: 1_000 }), changelog);
    assert.strictEqual(cutEntry(changelog, { version: "3.0.0", link, limit: 10 }), changelog);
  });

  it("cuts between two changes, at every length, and keeps the links whole", () => {
    const minor = `### Minor Changes\n\n${change(5, "", "Five.")}`;
    const both = `${minor}\n\n${change(4, "", "Four.")}`;
    const seen = new Set<string>();
    for (let limit = 230; limit < entry.length; limit++) {
      const text = cut(entry, limit);
      seen.add(text);
    }
    // never a heading with nothing under it
    assert.deepStrictEqual([...seen], [`${minor}\n\n${notice}`, `${both}\n\n${notice}`]);
  });

  it("cuts a single change that is too long at a line, and closes its code", () => {
    const code = Array.from({ length: 50 }, (_, line) => `const value${line} = ${line};`);
    const text = cut(change(9, "", "```ts", ...code, "```", "", "The end."), 400);
    assert.match(text, /^- \[#9\]/);
    assert.match(text, /\n {2}const value\d+ = \d+;\n {2}```\n\n\*\*The list goes on:\*\*/);
    assert.isTrue(text.endsWith(notice));
  });

  it("keeps the changes before one that is too long", () => {
    const text = cut(`${change(9)}\n\n${change(8, "", "y".repeat(500))}\n\n${change(7)}`, 400);
    assert.strictEqual(text, `${change(9)}\n\n${notice}`);
  });

  it("does so for the first version, and at the limit of GitHub when none is given", () => {
    const changes = Array.from({ length: 200 }, (_, index) => change(index, "", "z".repeat(1_000)));
    const changelog = `# a-package\n\n## 2.0.0\n\n${changes.join("\n\n")}\n`;
    const result = cutEntry(changelog, { version: "2.0.0", link });
    const text = result.slice("# a-package\n\n## 2.0.0".length);
    assert.isAtMost(text.length, RELEASE_LIMIT);
    assert.isAbove(text.length, RELEASE_LIMIT - 1_500);
    assert.isTrue(text.trim().endsWith(notice));
  });
});

describe("the line on the dependencies", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("names a commit once, however many changesets it has", async () => {
    const [squash, other] = ["a".repeat(40), "b".repeat(40)] as const;
    const commitUrl = (commit: string) => `https://github.com/example/repo/commit/${commit}`;
    /** What GitHub says of a commit that somebody pushed with no pull request. */
    const known = (commit: string) => ({
      commitUrl: commitUrl(commit),
      associatedPullRequests: { nodes: [] },
      author: { user: null },
    });
    vi.stubEnv("GITHUB_TOKEN", "none");
    vi.stubGlobal("fetch", async () => {
      const repo = { [`commit__${squash}`]: known(squash), [`commit__${other}`]: known(other) };
      return Response.json({ data: { repo__0: repo } });
    });

    const line = await lines.getDependencyReleaseLine(
      [squash, squash, other, squash].map((commit, index) => ({
        id: `change-${index}`,
        commit,
        summary: "A change.",
        releases: [],
      })),
      [
        {
          name: "a-package",
          type: "patch",
          oldVersion: "1.0.0",
          newVersion: "1.0.1",
          changesets: [],
          packageJson: { name: "a-package", version: "1.0.1" },
          dir: "packages/a-package",
        },
      ],
      { repo: "example/repo" },
    );
    const links = `[\`aaaaaaa\`](${commitUrl(squash)}), [\`bbbbbbb\`](${commitUrl(other)})`;
    assert.strictEqual(line, `- Updated dependencies [${links}]:\n  - a-package@1.0.1`);
  });
});
