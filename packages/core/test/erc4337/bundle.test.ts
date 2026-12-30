import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: erc4337", bundling, () => {
  it("a program ships the smart account it names, and no other", async () => {
    // the factory of one, the contract of another, what a passkey is asked with, a paymaster
    // service, and a name that only `EntryPoint.Contract` declares
    const marks = {
      coinbase: "0xba5ed110efdba3d005bfc882d75358acbbb85842",
      simple7702: "0xa46cc63ebf4bd77888aa327837d20b23a63a56b5",
      passkey: "There are no passkeys here",
      paymaster: "pm_getPaymasterStubData",
      contract: `"AccountDeployed"`,
    };
    const holds = async (program: string) => {
      const code = await bundled(
        `import { Tx } from ${entry("index")};
         import { Bundler, EntryPoint, Passkey, Paymaster, SmartAccount } from ${entry("erc4337")};
         console.log(Tx.send, Bundler.layer, ${program});`,
      );
      return Object.entries(marks).flatMap(([name, mark]) => (code.includes(mark) ? [name] : []));
    };
    assert.deepStrictEqual(await holds(`SmartAccount.signer(SmartAccount.coinbase())`), [
      "coinbase",
    ]);
    assert.deepStrictEqual(await holds(`SmartAccount.signer(SmartAccount.simple7702())`), [
      "simple7702",
    ]);
    assert.deepStrictEqual(
      await holds(`SmartAccount.sponsored(SmartAccount.coinbase()), Paymaster.layer`),
      ["coinbase", "paymaster"],
    );
    assert.deepStrictEqual(
      await holds(`SmartAccount.signer(SmartAccount.coinbasePasskey(saved)), Passkey.browser`),
      ["coinbase", "passkey"],
    );
    assert.deepStrictEqual(await holds(`EntryPoint.Contract`), ["contract"]);
    // and a program that sends with a key ships nothing of smart accounts
    const key = await bundled(
      `import { Signer, Tx } from ${entry("index")}; console.log(Tx.send, Signer.privateKey);`,
    );
    assert.notInclude(key, "eth_estimateUserOperationGas");
    assert.notInclude(key, "eth_getUserOperationReceipt");
    // but for the entry points: a wait may be for the wallet of a contract account, and reads them
    assert.include(key, "0x4337084d9e255ff0702461cf8895ce9e3b5ff108");
  });
});
