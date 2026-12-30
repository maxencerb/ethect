/**
 * What the workflows of GitHub may do. Whoever changes one of these lines can publish the packages, or
 * run the code of somebody else where that is possible, and no other check would say so.
 */
import { readdirSync, readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";

const github = new URL("../../../.github/", import.meta.url);

/** Each workflow and each action of the repository, by its path in `.github`. */
const files = readdirSync(github, { recursive: true, encoding: "utf8" })
  .filter((path) => path.endsWith(".yml"))
  .map((path) => ({ path, text: readFileSync(new URL(path, github), "utf8") }));

/** The text of each job of a workflow, by its name: what is indented under `jobs:`. */
const jobsOf = (text: string): ReadonlyArray<readonly [name: string, job: string]> =>
  text
    .slice(text.indexOf("\njobs:\n"))
    .split(/^ {2}(?=[\w-]+:$)/m)
    .slice(1)
    .map((job) => [job.slice(0, job.indexOf(":")), job]);

/** Every line that has `word`, without the comments. */
const linesWith = (word: string) =>
  files.flatMap(({ path, text }) =>
    text
      .split("\n")
      .filter((line) => !line.trimStart().startsWith("#") && line.includes(word))
      .map((line) => ({ path, line: line.trim() })),
  );

describe("the workflows", () => {
  it("run the actions of others at a commit, with the version it is", () => {
    const used = linesWith("uses:").filter(({ line }) => !line.includes("uses: ./"));
    assert.isAbove(used.length, 10);
    for (const { path, line } of used) {
      assert.match(line, /uses: [\w-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, path);
    }
  });

  it("leave no token in a checkout, where the code of a package could read it", () => {
    for (const { path, text } of files) {
      for (const step of text
        .split(/^ *- /m)
        .filter((each) => each.includes("actions/checkout@"))) {
        assert.include(step, "persist-credentials: false", path);
      }
    }
  });

  it("start for no event that gives the code of a pull request more than it has", () => {
    assert.deepEqual([...linesWith("pull_request_target"), ...linesWith("workflow_run:")], []);
  });

  // The night runs other tasks under the same names, and a pull request restores the newest results.
  it("keep nothing of the night, which would leave a pull request nothing to replay", () => {
    const { text } = files.find(({ path }) => path === "workflows/checks.yml")!;
    for (const [name, job] of jobsOf(text)) {
      if (job.includes("tasks:")) assert.include(job, "keep: ${{ !inputs.night }}", name);
    }
  });

  it("give the right to publish to one job, in its environment, which restores no cache", () => {
    const able = files.flatMap(({ path, text }) =>
      jobsOf(text)
        .filter(([, job]) => /^ *id-token: write/m.test(job))
        .map(([name, job]) => ({ at: `${path} ${name}`, job })),
    );
    assert.deepEqual(
      able.map(({ at }) => at),
      ["workflows/release.yml publish"],
    );
    assert.strictEqual(linesWith("id-token: write").length, 1);
    const { job } = able[0]!;
    assert.match(job, /^ {4}environment: npm$/m);
    // The action `setup` keeps and restores what `vp run` did when it is given a name for it.
    assert.notMatch(job, /actions\/cache|^ *tasks:/m);
  });
});
