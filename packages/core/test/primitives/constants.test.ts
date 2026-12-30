import { assert, describe, it } from "@effect/vitest";
import { ethAddress, getAddress, zeroAddress, zeroHash } from "viem";
import { Address, Ev, Hash } from "../../src/index.ts";

describe("the constants of Address and Hash", () => {
  for (const [name, address, expected] of [
    ["zero", Address.zero, zeroAddress],
    ["ether", Address.ether, ethAddress],
  ] as const) {
    it(`Address.${name} is the one viem has, as this library keeps an address`, () => {
      assert.strictEqual<string>(address, expected.toLowerCase());
      assert.isTrue(Address.isAddress(address));
      assert.strictEqual(Address.makeUnsafe(expected), address);
      assert.strictEqual<string>(Address.checksum(address), getAddress(expected));
    });
  }

  it("Address.ether is written as ERC-7528 writes it, and is not where the logs of ether come from", () => {
    assert.strictEqual<string>(
      Address.checksum(Address.ether),
      "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
    );
    assert.notStrictEqual(Address.ether, Ev.ether);
  });

  it("Hash.zero is the one viem has", () => {
    assert.strictEqual(Hash.zero, zeroHash);
    assert.isTrue(Hash.isHash(Hash.zero));
    assert.strictEqual(Hash.makeUnsafe(Hash.zero), Hash.zero);
  });
});
