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
  it.each([
    ["safe/SafeApp.ts", ["signer/Signer.ts", "tx/Tx.ts", "primitives/Address.ts"]],
    ["safe/SafeQueue.ts", ["safe/Safe.ts", "primitives/Address.ts", "primitives/Hash.ts"]],
    [
      "safe/Safe.ts",
      [
        "safe/SafeQueue.ts",
        "call/Call.ts",
        "contract/Contract.ts",
        "contract/Fn.ts",
        "errors/AbiError.ts",
        "primitives/Address.ts",
        "primitives/Hash.ts",
        "primitives/Hex.ts",
        "signer/Signer.ts",
        "transport/Transport.ts",
        "tx/Tx.ts",
      ],
    ],
  ])("%s names what its signatures hold through the public modules that export it", (file, all) => {
    const imported = importsOf(resolve(src, file)).map((path) => relative(src, path));
    assert.includeMembers(imported, all);
  });
});
