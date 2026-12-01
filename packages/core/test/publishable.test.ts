import { assert, describe, it } from "@effect/vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/publishable.ts", import.meta.url));

/** The list the script reads when it is given none: the one of the repository. */
const repositoryList = fileURLToPath(
  new URL("../../../apps/docs/scripts/pending.json", import.meta.url),
);

/** Runs the script `prepublishOnly` runs, on a list that holds `content`, or on none. */
const publishable = (content?: string) => {
  const directory = mkdtempSync(join(tmpdir(), "ethect-pending-"));
  const list = join(directory, "pending.json");
  if (content !== undefined) writeFileSync(list, content);
  const run = spawnSync(process.execPath, [script, list], { encoding: "utf8" });
  rmSync(directory, { recursive: true });
  return { status: run.status, said: run.stderr.trim().replace(list, "pending.json") };
};

describe("publishing", { timeout: 30_000 }, () => {
  it("is refused while a name is pending, with how many are", () => {
    assert.deepStrictEqual(publishable(`["Tx.simulate", "Abi.parse", "Ens.address"]`), {
      status: 1,
      said: "@ethect/core is not published: 3 names are still pending in pending.json: each is a function that is not built yet.",
    });
    assert.include(publishable(`["Tx.simulate"]`).said, "1 name is still pending");
  });

  it("goes on when the list is empty, or is gone", () => {
    assert.deepStrictEqual(publishable("[]"), { status: 0, said: "" });
    assert.deepStrictEqual(publishable(), { status: 0, said: "" });
  });

  it("is refused when the list cannot be read as one", () => {
    const { status, said } = publishable(`{ "Tx.simulate": true }`);
    assert.strictEqual(status, 1);
    assert.include(said, "is not a list of names");
  });

  it("does what the list of the repository says: refused with the count while it holds names, going on once it is empty", () => {
    const names: ReadonlyArray<string> = existsSync(repositoryList)
      ? JSON.parse(readFileSync(repositoryList, "utf8"))
      : [];
    const still = names.length === 1 ? "1 name is" : `${names.length} names are`;
    const run = spawnSync(process.execPath, [script], { encoding: "utf8" });
    assert.deepStrictEqual(
      { status: run.status, said: run.stderr.trim() },
      names.length === 0
        ? { status: 0, said: "" }
        : {
            status: 1,
            said: `@ethect/core is not published: ${still} still pending in apps/docs/scripts/pending.json: each is a function that is not built yet.`,
          },
    );
  });
});
