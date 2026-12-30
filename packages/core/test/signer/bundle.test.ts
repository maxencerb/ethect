import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: signer", bundling, () => {
  it("a page that signs in ships nothing that sends, and a key ships no page", async () => {
    const using = (name: string) =>
      bundled(`import { SignOnly } from ${entry("index")}; console.log(${name});`);
    const page = await using("SignOnly.page");
    assert.include(page, "wallet_switchEthereumChain");
    assert.notInclude(page, "eth_sendTransaction");
    assert.notInclude(await using("SignOnly.privateKey"), "eth_accounts");
  });
});
