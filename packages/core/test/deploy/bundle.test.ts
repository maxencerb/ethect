import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: deploy", bundling, () => {
  it("a program ships the factory of deployments when it names it, and only then", async () => {
    const from = entry("index");
    const at = `"0x${"70".repeat(20)}"`;
    const FACTORY = "0x4e59b44847b379578588920ca78fbf26c0b4956c";
    const sending = await bundled(
      `import { Erc20, Tx } from ${from}; console.log(Erc20(${at}).transfer(${at}, 1n).pipe(Tx.send));`,
    );
    const deploying = await bundled(
      `import { Deploy, Tx } from ${from}; console.log(Deploy.fromJson([], "0x6001")().pipe(Tx.send), Deploy.deployed);`,
    );
    const placing = await bundled(
      `import { Deploy, Tx } from ${from}; console.log(Deploy.fromJson([], "0x6001")().pipe(Deploy.deterministic("0x"), Tx.send));`,
    );
    for (const code of [sending, deploying]) {
      assert.notInclude(code, FACTORY);
      assert.notInclude(code, `"AlreadyDeployed"`);
    }
    // what reads a bytecode is of deployments, and a JSON ABI brings no reader of signatures
    assert.notInclude(sending, "The bytecode");
    assert.include(deploying, "The bytecode");
    assert.notInclude(deploying, "Only payable follows");
    assert.include(placing, FACTORY);
    assert.include(placing, `"AlreadyDeployed"`);
    assert.notInclude(placing, "it was not deployed on this chain");
  });
});
