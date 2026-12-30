import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: mnemonic", bundling, () => {
  it("a program ships seed phrases when it imports them, the word lists it names, and no other", async () => {
    // what each is made of: the key every tree of BIP-32 starts with, and the first words of a list
    const marks = {
      derivation: `"Bitcoin seed"`,
      english: "abandon ability able",
      french: "abaisser abandon",
    };
    const holds = (code: string) =>
      Object.entries(marks).flatMap(([name, mark]) => (code.includes(mark) ? [name] : []));
    // a new private key is no phrase: it comes with the signers
    const keys = await bundled(
      `import { Signer } from ${entry("index")};
       console.log(Signer.privateKey, Signer.generatePrivateKey);`,
    );
    assert.deepStrictEqual(holds(keys), []);
    const lists = `import { english } from ${entry("mnemonic/wordlists/english")};
       import { french } from ${entry("mnemonic/wordlists/french")};`;
    const sending = await bundled(
      `import { Mnemonic } from ${entry("mnemonic")};
       ${lists}
       console.log(Mnemonic.make, Mnemonic.signer, english);`,
    );
    assert.deepStrictEqual(holds(sending), ["derivation", "english"]);
    assert.include(sending, "eth_sendRawTransaction");
    // a program that derives a key and signs with it ships nothing that sends
    const signing = await bundled(
      `import { Mnemonic } from ${entry("mnemonic")};
       import { SignOnly } from ${entry("index")};
       ${lists}
       console.log(Mnemonic.make, Mnemonic.toSeed, Mnemonic.privateKey, SignOnly.privateKey, french);`,
    );
    assert.deepStrictEqual(holds(signing), ["derivation", "french"]);
    assert.notInclude(signing, "eth_sendRawTransaction");
    // and a new phrase is written without deriving anything
    const fresh = await bundled(
      `import { Mnemonic } from ${entry("mnemonic")};
       ${lists}
       console.log(Mnemonic.generate(english));`,
    );
    assert.deepStrictEqual(holds(fresh), ["english"]);
  });
});
