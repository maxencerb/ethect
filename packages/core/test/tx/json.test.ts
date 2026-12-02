import { assert, describe, it } from "@effect/vitest";
import { Option } from "effect";
import { Address, type Hash, Tx } from "../../src/index.ts";

const alice = Address.makeUnsafe("0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const hashOf = (byte: string) => `0x${byte.repeat(32)}` as Hash.Hash;

/** What a key gives for two calls: a hash each, and what each went out with. */
const ofAKey: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hashOf("aa"), hashOf("bb")],
  nonces: [7, 8],
  fields: [
    { nonce: 7, gas: 21_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 10n ** 9n },
    {
      nonce: 8,
      gas: 60_000n,
      gasPrice: 3n * 10n ** 9n,
      accessList: [{ address: alice, storageKeys: [hashOf("01")] }],
      type: "eip2930",
    },
  ],
  from: alice,
  chainId: 1,
};

/** What a wallet gives for one call: the hash, and nothing it does not know. */
const ofAWallet: Tx.Transactions = {
  _tag: "Transactions",
  hashes: [hashOf("cc")],
  from: alice,
  chainId: 8453,
};

const handle: Tx.Handle = {
  _tag: "Handle",
  kind: "eip5792",
  id: "0xb47c",
  from: alice,
  chainId: 10,
};

describe("Tx.toJson and Tx.fromJson", () => {
  for (const [name, pending] of [
    ["of a key, with what each transaction went out with", ofAKey],
    ["of a wallet, which says the hash alone", ofAWallet],
    ["that is a handle", handle],
  ] as const) {
    it(`a pending ${name} is read back as it was written`, () => {
      assert.deepStrictEqual(Tx.fromJson(Tx.toJson(pending)), Option.some(pending));
    });
  }

  it("the fees are written as the hex quantities a node writes", () => {
    const { fields } = JSON.parse(Tx.toJson(ofAKey));
    assert.deepStrictEqual(fields[0], {
      nonce: 7,
      gas: "0x5208",
      maxFeePerGas: "0x4a817c800",
      maxPriorityFeePerGas: "0x3b9aca00",
    });
  });

  it("the addresses are written in EIP-55: the sender, and those of an access list", () => {
    const checksummed = Address.checksum(alice);
    const { from, fields } = JSON.parse(Tx.toJson(ofAKey));
    assert.strictEqual(from, checksummed);
    assert.deepStrictEqual(fields[1].accessList, [
      { address: checksummed, storageKeys: [hashOf("01")] },
    ]);
    for (const pending of [ofAKey, ofAWallet, handle]) {
      assert.notInclude(Tx.toJson(pending), alice);
    }
  });

  it("JSON.stringify alone throws on a pending of a key: its fees are bigints", () => {
    assert.throws(() => JSON.stringify(ofAKey), TypeError);
    // one that holds none is the same text, but for its address, which is in EIP-55
    const from = Address.checksum(alice);
    assert.strictEqual(Tx.toJson(ofAWallet), JSON.stringify({ ...ofAWallet, from }));
    assert.strictEqual(Tx.toJson(handle), JSON.stringify({ ...handle, from }));
  });

  it("reads what was stored before a pending held its fees", () => {
    // written with `JSON.stringify(pending)`, as the pages said until now
    const transactions = `{"_tag":"Transactions","hashes":["${hashOf("aa")}"],"nonces":[7],"from":"${alice}","chainId":1}`;
    assert.deepStrictEqual(
      Tx.fromJson(transactions),
      Option.some({
        _tag: "Transactions" as const,
        hashes: [hashOf("aa")],
        nonces: [7],
        from: alice,
        chainId: 1,
      }),
    );
    const stored = `{"_tag":"Handle","kind":"eip5792","id":"0xb47c","from":"${alice}","chainId":10}`;
    assert.deepStrictEqual(Tx.fromJson(stored), Option.some(handle));
  });

  it("an address in lower case, as it was stored before, is read as the address it is", () => {
    const checksummed = Address.checksum(alice);
    for (const pending of [ofAKey, ofAWallet, handle]) {
      const stored = Tx.toJson(pending).replaceAll(checksummed, alice);
      assert.include(stored, alice);
      assert.deepStrictEqual(Tx.fromJson(stored), Option.some(pending));
    }
    // and in upper case, which no one wrote: the case is not read as a checksum
    const upper = `0x${alice.slice(2).toUpperCase()}`;
    const shouted = Tx.toJson(ofAWallet).replace(checksummed, upper);
    assert.deepStrictEqual(Tx.fromJson(shouted), Option.some(ofAWallet));
  });

  it("nothing stored, and what is no pending, are none: it never throws", () => {
    const not = [
      null,
      undefined,
      "",
      "not json",
      "null",
      "[]",
      "{}",
      '{"_tag":"Transactions"}',
      '{"_tag":"Elsewhere","hashes":[],"from":"0x00","chainId":1}',
      // a hash that is not one, a chain id that is no count, a fee that is no quantity
      Tx.toJson(ofAWallet).replace(hashOf("cc"), "0xcc"),
      Tx.toJson(ofAWallet).replace("8453", "-1"),
      Tx.toJson(ofAWallet).replace("8453", "1.5"),
      Tx.toJson(ofAKey).replace('"0x5208"', '"a lot"'),
      Tx.toJson(ofAKey).replace('"0x5208"', "21000.5"),
      Tx.toJson(handle).replace('"0xb47c"', "7"),
    ];
    for (const text of not) assert.deepStrictEqual(Tx.fromJson(text), Option.none(), String(text));
  });

  it("what it does not know of is left out, and the rest is read", () => {
    const stored = JSON.stringify({ ...ofAWallet, later: "a field of a later version" });
    assert.deepStrictEqual(Tx.fromJson(stored), Option.some(ofAWallet));
  });
});
