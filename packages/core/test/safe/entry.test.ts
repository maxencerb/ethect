import { assert, describe, it } from "@effect/vitest";
import { relative, resolve } from "node:path";
import { importsOf, reachedFrom, src } from "../harness/modules.ts";

// A bundler cannot ship what no import leads to: this holds whatever it shakes off.
describe("the entry points", () => {
  it.each(["index.ts", "rpc.ts", "chains.ts", "ens.ts"])(
    "%s reaches nothing of a Safe",
    (entry) => {
      assert.deepStrictEqual(
        [...reachedFrom(entry)].filter((file) => file.startsWith("safe")),
        [],
      );
    },
  );

  it("safe.ts reaches the page around, and nothing written for tests", () => {
    const reached = reachedFrom("safe.ts");
    assert.isTrue(reached.has("safe/app/provider.ts"));
    assert.deepStrictEqual(
      [...reached].filter((file) => file.startsWith("testing") || file.includes("bytecode/Test")),
      [],
    );
  });

  // TypeScript names a type through a module that exports it and has a path of its own.
  it("SafeApp.ts names what its signatures hold through the public modules that export it", () => {
    const imported = importsOf(resolve(src, "safe/SafeApp.ts")).map((file) => relative(src, file));
    assert.includeMembers(imported, ["signer/Signer.ts", "tx/Tx.ts", "primitives/Address.ts"]);
  });
});
