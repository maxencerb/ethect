import { assert, describe, it } from "@effect/vitest";
import { hashTypedData } from "viem";
import { Address, Hash } from "../../src/index.ts";
import { hash } from "../../src/safe/message.ts";

const address = Address.makeUnsafe("0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe");
const digest = Hash.keccak256Utf8("a digest");

/** The hash as viem writes the typed data of a Safe message. */
const reference = (chainId: number | undefined) =>
  hashTypedData({
    domain: { verifyingContract: address, ...(chainId === undefined ? {} : { chainId }) },
    types: { SafeMessage: [{ name: "message", type: "bytes" }] },
    primaryType: "SafeMessage",
    message: { message: digest },
  });

describe("the hash of a message of a Safe", () => {
  it("is of the Safe and its chain", () => {
    for (const chainId of [1, 100, 8453, 11155111]) {
      for (const version of ["1.3.0", "1.3.0+L2", "1.4.1", "1.5.0", "2.0.0", "10.0.0"]) {
        assert.strictEqual(hash({ address, chainId, version }, digest), reference(chainId));
      }
      assert.strictEqual(hash({ address, chainId }, digest), reference(chainId));
    }
  });

  it("has no chain before 1.3.0", () => {
    for (const version of ["0.1.0", "1.0.0", "1.1.1", "1.2.0"]) {
      assert.strictEqual(hash({ address, chainId: 1, version }, digest), reference(undefined));
    }
  });
});
