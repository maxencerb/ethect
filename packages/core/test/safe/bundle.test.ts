import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: safe", bundling, () => {
  it("a program ships what asks Safe's service when it names that queue, and only then", async () => {
    const service = "multisig-transactions";
    const signing = `import { Safe, SafeQueue } from ${entry("safe")};
      console.log(Safe.signer`;
    assert.include(await bundled(`${signing}, SafeQueue.hosted);`), service);
    const inMemory = await bundled(`${signing}, SafeQueue.memory);`);
    for (const other of [service, "The store of the queue"]) assert.notInclude(inMemory, other);
    // an app in a Safe leaves all of that to the page around
    const inside = await bundled(
      `import { SafeApp } from ${entry("safe")}; console.log(SafeApp.wallets);`,
    );
    for (const part of [service, "execTransaction", "createProxyWithNonce"]) {
      assert.notInclude(inside, part);
    }
  });
});
