/**
 * Which rules a chain has for the code of an account that delegates, on a node the test writes. The
 * block says it once Glamsterdam is there. Where it does not, the price of an authorization does:
 * 25,000 before the fork and 7,816 since. It is not always what two estimates are apart.
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect } from "effect";
import { Address, type Hex, RpcError, Transport } from "../../../src/index.ts";
import { unsigned } from "../../../src/signer/local/authorizations.ts";
import { alone } from "../../../src/signer/local/gas.ts";
import type * as TransactionRequest from "../../../src/rpc/shapes/execution/TransactionRequest.ts";
import { simple7702 } from "../../fixtures/delegates.ts";
import { ANVIL, alice, bob } from "./kit.ts";

/** What a chain charges: for a transaction, a byte, and at least for a byte (EIP-7623). */
const before = { base: 21_000, byte: 16, floor: 40, price: 25_000 };
const since = { base: 15_000, byte: 16, floor: 64, price: 7_816 };

/** An estimate is a few gas more than what is used: a node stops when it is near enough. */
const geth = (rules: typeof before) => ({ ...rules, price: rules.price + 340 });

/** A node that charges that, with what it measured. */
const node = (rules: typeof before) => {
  const measured: Array<TransactionRequest.TransactionRequest> = [];
  const transport = Transport.Transport.of({
    request: (method, params) => {
      if (method !== "eth_estimateGas") {
        return Effect.fail(RpcError.fromWire({ code: -32601, message: `no method ${method}` }));
      }
      const [call] = params as readonly [TransactionRequest.TransactionRequest];
      measured.push(call);
      const bytes = ((call.data ?? "0x").length - 2) / 2;
      const gas = Math.max(
        rules.base + rules.floor * bytes,
        rules.base + rules.byte * bytes + rules.price * (call.authorizationList?.length ?? 0),
      );
      return Effect.succeed(`0x${gas.toString(16)}`);
    },
  });
  return { measured, provide: Effect.provideService(Transport.Transport, transport) };
};

const own = unsigned(simple7702.address, ANVIL);
const ofOther = unsigned(bob.address, ANVIL);
const ff = (bytes: number): Hex.Hex => `0x${"ff".repeat(bytes)}`;

const CODE = 35_190n;
const block = { gasLimit: 60_000_000n };
const forked = { ...block, blockAccessListHash: ff(32) };

describe("the code of an account that delegates", () => {
  it.effect.each([
    // the two estimates of the call are the price of one apart: nothing else is asked
    ["ether", before, "0x", [own], block, 0n, 2],
    ["ether, on a node that says a little more", geth(before), "0x", [own], block, 0n, 2],
    // the bytes hide a part of it, or all of it
    ["700 bytes", before, ff(700), [own], block, 0n, 4],
    ["900 bytes", before, ff(900), [own], block, 0n, 4],
    ["4,000 bytes", before, ff(4_000), [own], block, 0n, 4],
    // several together say nothing of one: three cost 23,448 since the fork
    ["beside those of others", before, "0x", [own, ofOther, ofOther], block, 0n, 4],
    ["beside those of others, with data", before, ff(1_500), [own, ofOther], block, 0n, 4],
    // a test node whose last block is older than its rules
    ["ether, since the fork", since, "0x", [own], block, CODE, 4],
    ["ether, since the fork, a little more", geth(since), "0x", [own], block, CODE, 4],
    ["700 bytes, since the fork", since, ff(700), [own], block, CODE, 4],
    ["beside one, since the fork", since, "0x", [own, ofOther], block, CODE, 4],
    ["beside two, since the fork", since, "0x", [own, ofOther, ofOther], block, CODE, 4],
    ["ether, of a node that gives no block", since, "0x", [own], undefined, CODE, 4],
    // the block says it: the price is not asked for
    ["ether, on a block of the fork", since, "0x", [own], forked, CODE, 2],
    ["beside one, on a block of the fork", since, "0x", [own, ofOther], forked, CODE, 2],
    // the account takes none
    ["a revoke", since, "0x", [unsigned(Address.zero, ANVIL)], block, 0n, 2],
    ["nothing", since, "0x", undefined, block, 0n, 1],
  ] as const)("is in the limit since Glamsterdam, and not before: %s", (args) =>
    Effect.gen(function* () {
      const [, rules, data, authorizationList, latest, code, requests] = args;
      const { measured, provide } = node(rules);
      const fields = authorizationList === undefined ? {} : { authorizationList };
      const call = { to: bob.address, data, value: 0n };
      const gas = yield* alone(alice.address, call, fields, Effect.succeed(latest)).pipe(provide);
      assert.strictEqual(gas.code, code);
      const all = gas.used + code;
      assert.strictEqual(gas.limit, all === 21_000n ? all : (all * 6n) / 5n);
      assert.lengthOf(measured, requests);
    }),
  );
});
