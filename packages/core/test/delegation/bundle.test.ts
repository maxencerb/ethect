import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: delegation", bundling, () => {
  it("a program ships what delegates when it names it, and only then", async () => {
    // the start of the batch of ERC-7821, the address of a delegate, a message of the batching,
    // one of the check
    const marks = {
      erc7821: "${word(64)}",
      delegate: "0xe6cae83bde06e4c305530e199d7217f42808555b",
      batching: "it runs no batch through",
      check: "DelegationSkipped",
    };
    const holds = async (program: string) => {
      const code = await bundled(
        `import { Delegation, Signer, Tx } from ${entry("index")}; ${program}`,
      );
      return Object.entries(marks).flatMap(([name, mark]) => (code.includes(mark) ? [name] : []));
    };
    // a signer with a key that sends: it can authorize, and ships none of the module
    const sending = `console.log(Tx.send, Signer.privateKey, Signer.signAuthorization, Tx.delegate);`;
    assert.deepStrictEqual(await holds(sending), []);
    assert.deepStrictEqual(await holds(`console.log(Delegation.get, Delegation.revoke);`), []);
    assert.deepStrictEqual(await holds(`console.log(Delegation.check);`), ["check"]);
    assert.deepStrictEqual(
      await holds(`console.log(Delegation.batching(Delegation.simple7702));`),
      ["delegate", "batching"],
    );
    assert.deepStrictEqual(await holds(`console.log(Delegation.erc7821("0x"));`), ["erc7821"]);
  });
});
