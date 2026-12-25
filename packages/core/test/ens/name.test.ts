import { assert, describe, it } from "@effect/vitest";
import { bytesToHex } from "viem";
import { namehash as viemNamehash, packetToBytes } from "viem/ens";
import { dnsEncoded, namehash } from "../../src/ens/name.ts";

// what the contracts take of a name, against viem: the same node, the same DNS encoding
const names = [
  "",
  "eth",
  "vitalik.eth",
  "a.b.c.d.eth",
  "jesse.base.eth",
  "raffy\u{1f6b4}\u200d♂.eth",
  "éè.xyz",
  // a label of 255 bytes is the longest DNS writes, one of 256 is written as its hash
  `${"a".repeat(255)}.eth`,
  `${"a".repeat(256)}.eth`,
  `${"é".repeat(128)}.eth`,
];

describe("a name as the contracts take it", () => {
  it.each(names)("the node of %j is the one viem computes", (name) => {
    assert.strictEqual(namehash(name), viemNamehash(name));
  });

  it.each(names)("the DNS encoding of %j is the one viem writes", (name) => {
    assert.strictEqual(dnsEncoded(name), bytesToHex(packetToBytes(name)));
  });

  it("the known nodes", () => {
    assert.strictEqual(namehash(""), `0x${"00".repeat(32)}`);
    assert.strictEqual(
      namehash("eth"),
      "0x93cdeb708b7545dc668eb9280176169d1c33cfd8ed6f04690a0bcc88a93fc4ae",
    );
    assert.strictEqual(dnsEncoded(""), "0x00");
    assert.strictEqual(dnsEncoded("vitalik.eth"), "0x07766974616c696b0365746800");
  });

  // a book pasted in the field of a name: it is a name of many labels, and has no address
  it("a name of a hundred thousand labels is written, as any other", () => {
    const encoded = dnsEncoded(`${"a.".repeat(100_000)}eth`);
    assert.strictEqual(encoded, `0x${"0161".repeat(100_000)}0365746800`);
  });

  it("a label too long for DNS is its hash, in brackets", () => {
    const encoded = dnsEncoded(`${"a".repeat(256)}.eth`);
    // 66 bytes: a bracket, 64 hex digits, a bracket
    assert.strictEqual(encoded.slice(2, 4), "42");
    assert.strictEqual(encoded.length, 2 + 2 * (1 + 66 + 1 + 3 + 1));
  });
});
