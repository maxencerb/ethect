import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import { compile, target } from "../scripts/contracts.ts";

const hasForge = () => {
  try {
    execFileSync("forge", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};

describe.skipIf(!hasForge())("the contracts", () => {
  it("are checked in as their sources compile", { timeout: 120_000 }, () => {
    assert.strictEqual(readFileSync(target, "utf8"), compile(), "run node scripts/contracts.ts");
  });
});
