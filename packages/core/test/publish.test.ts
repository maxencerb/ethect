import { assert, describe, it } from "@effect/vitest";
import { modeOf } from "../scripts/publish-mode.ts";
import { missingFrom } from "../scripts/tarball.ts";

describe("the script that publishes", () => {
  it("publishes in GitHub's Actions alone, and says why elsewhere", () => {
    assert.strictEqual(modeOf([], { GITHUB_ACTIONS: "true" }), "publish");
    for (const env of [{}, { CI: "true" }, { GITHUB_ACTIONS: "" }, { GITHUB_ACTIONS: "false" }]) {
      const mode = modeOf([], env);
      assert(typeof mode === "object");
      assert.include(mode.refused, "publishes to npm for real");
      assert.include(mode.refused, "`--dry-run`");
    }
  });

  it("plans and rehearses anywhere, and publishes for no flag it does not know", () => {
    for (const env of [{}, { GITHUB_ACTIONS: "true" }]) {
      assert.strictEqual(modeOf(["--plan"], env), "plan");
      assert.strictEqual(modeOf(["--dry-run"], env), "dry-run");
      for (const args of [["--dryrun"], ["--dry-run", "--plan"], ["publish"]]) {
        assert.isObject(modeOf(args, env));
      }
    }
  });

  it("refuses a tarball without what an agent reads", () => {
    const whole = [
      "package/package.json",
      "package/README.md",
      "package/LICENSE",
      "package/AGENTS.md",
      "package/CLAUDE.md",
      "package/dist/index.mjs",
      "package/dist/index.d.mts",
      "package/docs/README.md",
      "package/docs/api.md",
      "package/docs/guides/contracts.md",
    ];
    assert.deepStrictEqual(missingFrom(whole), []);
    for (const file of whole.slice(0, -1)) {
      const without = whole.filter((each) => each !== file);
      assert.deepStrictEqual(missingFrom(without), [file.replace("package/", "")]);
    }
    assert.deepStrictEqual(missingFrom(whole.slice(0, -1)), ["the pages of docs/"]);
  });
});
