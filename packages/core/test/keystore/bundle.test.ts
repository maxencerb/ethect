import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: keystore", bundling, () => {
  it("a program that opens no keystore ships neither its format nor its scrypt", async () => {
    // what each is made of: the cipher a file names, and the module the slow step comes from
    const marks = ["aes-128-ctr", "@noble/hashes/scrypt.js"];
    const signing = await bundled(
      `import { Signer, SignOnly } from ${entry("index")};
       console.log(Signer.privateKey, SignOnly.privateKey);`,
    );
    for (const mark of marks) assert.notInclude(signing, mark);
    const opening = await bundled(
      `import { Keystore } from ${entry("index")}; console.log(Keystore.decrypt);`,
    );
    for (const mark of marks) assert.include(opening, mark);
    // and one that opens a file ships nothing that sends
    assert.notInclude(opening, "eth_sendRawTransaction");
  });
});
