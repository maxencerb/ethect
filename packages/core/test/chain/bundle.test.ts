import { assert, describe, it } from "@effect/vitest";
import { bundled, bundling, entry } from "../harness/bundled.ts";

describe("bundle: chain", bundling, () => {
  it("a program ships the chains it names, and no other", async () => {
    const code = await bundled(`import { base } from ${entry("chains")}; console.log(base);`);
    assert.include(code, "https://mainnet.base.org");
    // nothing of Ethereum, of OP Mainnet or of a local node
    assert.notInclude(code, "etherscan");
    assert.notInclude(code, "optimism");
    assert.notInclude(code, "127.0.0.1");
    // a chain is data: it brings no transport
    assert.notInclude(code, "eth_chainId");
    assert.isBelow(code.length, 1850);
  });
});
