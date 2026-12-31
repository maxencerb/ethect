import { assert, describe, it } from "@effect/vitest";
import { EntryPoint, UserOperation } from "../../src/erc4337.ts";
import { nonceIn, outcomeOf } from "../../src/erc4337/operation/logs.ts";
import { type Address, Hash, type Hex } from "../../src/index.ts";
import type { Log, Receipt } from "../../src/rpc.ts";

const RAN = Hash.keccak256Utf8(
  "UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)",
);
const BEFORE = Hash.keccak256Utf8("BeforeExecution()");
const DEPLOYED = Hash.keccak256Utf8("AccountDeployed(bytes32,address,address,address)");
const TRANSFER = Hash.keccak256Utf8("Transfer(address,address,uint256)");

const token = `0x${"aa".repeat(20)}` as Address.Address;
const mine = Hash.keccak256Utf8("mine");
const theirs = Hash.keccak256Utf8("theirs");
const entryPoint = EntryPoint.v07;

const log = (address: Address.Address, data: Hex.Hex, ...topics: ReadonlyArray<Hash.Hash>) =>
  ({ address, topics, data }) as unknown as Log.Log;
const entered = (...topics: ReadonlyArray<Hash.Hash>) => log(entryPoint.address, "0x", ...topics);
const receipt = (...logs: ReadonlyArray<Log.Log>) => ({ logs }) as unknown as Receipt.Receipt;

const theirTransfer = log(token, "0x01", TRANSFER);
const myTransfer = log(token, "0x02", TRANSFER);

describe("UserOperation.logs", () => {
  it("is what one operation logged, up to its own event", () => {
    const bundle = receipt(
      entered(DEPLOYED, mine),
      entered(BEFORE),
      theirTransfer,
      entered(RAN, theirs),
      myTransfer,
      entered(RAN, mine),
    );
    assert.deepStrictEqual(UserOperation.logs(bundle, { entryPoint, hash: mine }), [
      myTransfer,
      entered(RAN, mine),
    ]);
    assert.deepStrictEqual(UserOperation.logs(bundle, { entryPoint, hash: theirs }), [
      theirTransfer,
      entered(RAN, theirs),
    ]);
  });

  it("starts after the checks when the operation is the first of its bundle", () => {
    const bundle = receipt(entered(DEPLOYED, mine), entered(BEFORE), entered(RAN, mine));
    assert.deepStrictEqual(UserOperation.logs(bundle, { entryPoint, hash: mine }), [
      entered(RAN, mine),
    ]);
  });

  it("is not cut by an event another contract made up", () => {
    const madeUp = log(token, "0x", RAN, mine);
    const bundle = receipt(entered(BEFORE), theirTransfer, madeUp, myTransfer, entered(RAN, mine));
    assert.lengthOf(UserOperation.logs(bundle, { entryPoint, hash: mine }), 4);
  });

  it("is empty for an operation that is not there", () => {
    const bundle = receipt(entered(BEFORE), theirTransfer, entered(RAN, theirs));
    assert.deepStrictEqual(UserOperation.logs(bundle, { entryPoint, hash: mine }), []);
  });
});

describe("what an event of the entry point says", () => {
  const ran = (data: Hex.Hex) =>
    outcomeOf(
      [entered(BEFORE), log(entryPoint.address, data, RAN, mine)],
      entryPoint.address,
      mine,
    );
  const word = (value: number) => value.toString(16).padStart(64, "0");

  it("is that the calls succeeded for a one alone", () => {
    assert.isTrue(ran(`0x${word(7)}${word(1)}${word(0)}${word(0)}`)?.success);
    assert.isFalse(ran(`0x${word(7)}${word(0)}${word(0)}${word(0)}`)?.success);
    assert.strictEqual(nonceIn(`0x${word(7)}`), 7n);
  });

  it("is nothing where its data is cut, or holds no digits", () => {
    for (const data of ["0x", `0x${word(7).slice(1)}`, `0x${"zz".repeat(128)}`] as const) {
      assert.isUndefined(nonceIn(data));
      // neither that the calls ran nor that they failed
      assert.isUndefined(ran(data));
    }
    assert.isUndefined(ran(`0x${word(7)}${word(2)}${word(0)}${word(0)}`));
  });
});
