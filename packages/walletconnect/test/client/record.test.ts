import { assert, describe, it } from "@effect/vitest";
import * as Record from "../../src/client/record.ts";
import * as Keys from "../../src/protocol/keys.ts";
import * as Namespaces from "../../src/protocol/namespaces.ts";
import { alice, bob } from "../harness/phone.ts";
import { approving, metadata } from "../harness/wallet.ts";

const base = {
  topic: "00",
  relay: "me",
  peer: metadata,
  since: 0,
  properties: {},
  scoped: {},
  selected: [alice, bob],
  key: undefined as unknown as Keys.Key,
};
const on = (chains: ReadonlyArray<number>) => Namespaces.read(approving(chains, [alice, bob]));

/** What this tab knows: on Base, with what the wallet said at 10. */
const here: Record.Record = {
  ...base,
  chainId: 8453,
  grants: on([1, 8453]),
  expiry: 700,
  applied: { update: 10, extend: 10, accountsChanged: 10 },
};
/** What another tab wrote, on mainnet: something else for each kind of message. */
const there = (applied: Record.Record["applied"]): Record.Record => ({
  ...base,
  chainId: 1,
  grants: on([1, 8453, 10]),
  selected: [bob, alice],
  expiry: 900,
  applied,
});

describe("a session that two tabs wrote", () => {
  it("is this tab's when the other one heard nothing later", () => {
    for (const applied of [
      {},
      { update: 10, extend: 10, accountsChanged: 10 },
      { update: 9, extend: 9, accountsChanged: 9 },
      // the chain is of each tab
      { chainChanged: 11 },
    ]) {
      assert.strictEqual(Record.joined(there(applied), here), here);
    }
  });

  it("has what the wallet approved last", () => {
    const later = there({ update: 11 });
    assert.deepStrictEqual(Record.joined(later, here), {
      ...here,
      grants: later.grants,
      expiry: 900,
      applied: { update: 11, extend: 10, accountsChanged: 10 },
    });
  });

  it("has the accounts the wallet selected last", () => {
    const joined = Record.joined(there({ update: 9, accountsChanged: 11 }), here);
    assert.deepStrictEqual(joined.selected, [bob, alice]);
    assert.strictEqual(joined.grants, here.grants);
    assert.deepStrictEqual(joined.applied, { update: 10, extend: 10, accountsChanged: 11 });
  });

  it("lasts for as long as the later end says, whoever heard of it", () => {
    assert.strictEqual(Record.joined(there({ extend: 11 }), here).expiry, 900);
    const longer = { ...here, expiry: 1000 };
    assert.strictEqual(Record.joined(there({ update: 11 }), longer).expiry, 1000);
  });

  it("stays on the chain of this tab, unless the wallet no longer approves it", () => {
    assert.strictEqual(Record.joined(there({ update: 11 }), here).chainId, 8453);
    const moved = { ...there({ update: 11 }), grants: on([1]) };
    assert.strictEqual(Record.joined(moved, here).chainId, 1);
  });
});
