import { assert, describe, it } from "@effect/vitest";
import * as Namespaces from "../../src/protocol/namespaces.ts";

const alice = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const bob = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const lower = alice.toLowerCase();

const accounts = (namespaces: unknown) =>
  Namespaces.accountsOf(Namespaces.read(namespaces)).map(
    ({ address, chainId }) => `${chainId} ${address}`,
  );

describe("namespaces", () => {
  it("has the chains of its accounts, and not those of `chains`", () => {
    const grants = Namespaces.read({
      eip155: {
        chains: ["eip155:1", "eip155:137"],
        accounts: [`eip155:1:${alice}`, `eip155:10:${alice}`],
        methods: ["personal_sign"],
        events: [],
      },
    });
    assert.deepStrictEqual(Namespaces.chainsOf(grants), [1, 10]);
    assert.isTrue(Namespaces.allows(grants, 10, "personal_sign"));
    assert.isFalse(Namespaces.allows(grants, 137, "personal_sign"));
    assert.isFalse(Namespaces.allows(grants, 1, "eth_sign"));
  });

  it("reads a namespace that is one chain, and keeps its methods to it", () => {
    const grants = Namespaces.read({
      "eip155:1": { accounts: [`eip155:1:${alice}`], methods: ["personal_sign"], events: [] },
      "eip155:8453": {
        accounts: [`eip155:8453:${bob}`],
        methods: ["wallet_sendCalls"],
        events: [],
      },
    });
    assert.deepStrictEqual(Namespaces.chainsOf(grants), [1, 8453]);
    assert.isTrue(Namespaces.allows(grants, 8453, "wallet_sendCalls"));
    assert.isFalse(Namespaces.allows(grants, 1, "wallet_sendCalls"));
  });

  it("leaves out what it cannot use, and keeps the rest", () => {
    assert.deepStrictEqual(
      accounts({
        solana: {
          accounts: [
            "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:7S3P4HxJpyyigGzodYwHtCxZyUQe9JiBMHyRWXArAaKv",
          ],
        },
        eip155x: { accounts: [`eip155x:1:${alice}`] },
        eip155: {
          accounts: [
            `eip155:1:${alice}`,
            `eip155:1:${lower}`,
            `eip155:${alice}`,
            alice,
            "eip155:1:0x1234",
            7,
            null,
          ],
          methods: "personal_sign",
        },
      }),
      [`1 ${lower}`],
    );
    for (const nothing of [undefined, null, [], "eip155", {}, { eip155: null }, { eip155: {} }]) {
      assert.deepStrictEqual(Namespaces.read(nothing), []);
    }
  });

  it("reads a chain and an address in every way a wallet writes them", () => {
    for (const written of [10, "10", "0xa", "0xA", "eip155:10"]) {
      assert.strictEqual(Namespaces.chainOf(written), 10, String(written));
    }
    for (const written of [0, -1, 1.5, "", "ten", "eip155:", null, {}, "0x"]) {
      assert.isUndefined(Namespaces.chainOf(written), JSON.stringify(written));
    }
    // a checksum that is wrong is still that address
    for (const written of [alice, lower, `eip155:10:${alice}`, alice.replace("d8dA", "D8da")]) {
      assert.strictEqual(Namespaces.addressOf(written), lower);
    }
  });

  it("asks for everything as optional, once", () => {
    assert.deepStrictEqual(Namespaces.proposed([1, 10, 1], ["a", "a"], ["b"]), {
      eip155: { chains: ["eip155:1", "eip155:10"], methods: ["a"], events: ["b"] },
    });
  });
});
