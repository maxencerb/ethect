import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: crypto", bundling, () => {
  it("a program that reads a signature ships no curve", async () => {
    const curve = "@noble/curves";
    const reading = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.fromHex, Signature.toHex);`,
    );
    assert.notInclude(reading, curve);
    // what recovers a signer does
    const recovering = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.recover);`,
    );
    assert.include(recovering, curve);
  });

  it("a program ships the code that validates signatures when it verifies one, and only then", async () => {
    const { creation } = await import("../../src/internal/bytecode/ValidateSigOffchain.ts");
    const validator = creation.slice(0, 200);
    const verifies = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.verifyMessage);`,
    );
    assert.include(verifies, validator);
    // an app in a Safe asks the Safe itself what it signed
    const inside = await bundled(
      `import { SafeApp } from ${entry("safe")}; console.log(SafeApp.wallets);`,
    );
    assert.include(inside, `"0x1626ba7e"`); // isValidSignature
    assert.notInclude(inside, validator);
  });

  it("a program that asks who signed ships no validator, and none of the reads", async () => {
    // the bytes ERC-6492 ends a wrapped signature with, which the validator's code holds
    const validator = "6492649264926492";
    const recovering = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.recoverMessage);`,
    );
    assert.notInclude(recovering, validator);
    assert.notInclude(recovering, "eth_call");
    const verifying = await bundled(
      `import { Signature } from ${entry("index")}; console.log(Signature.verifyMessage);`,
    );
    assert.include(verifying, validator);
    assert.include(verifying, "eth_call");
  });
});
