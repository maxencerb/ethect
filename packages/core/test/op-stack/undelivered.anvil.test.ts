import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { base, mainnet } from "../../src/chains.ts";
import { type Address, Erc20, Hash, Transport, Tx } from "../../src/index.ts";
import * as Bytes from "../../src/crypto/bytes.ts";
import { Deposit, OptimismPortal, Withdrawal } from "../../src/op-stack.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import { alice, as, bob, CBETH, impersonating, local, paired, statusOf } from "./kit.ts";

// The end of a withdrawal whose call failed, by the real messenger and the real bridge of
// Ethereum. The days of the proof are skipped: the portal is made to have finalised it.

const TO = "0x3d1f8c5b7a2e4960b8d7c6e5f4a39281706f5e4d" as Address.Address;

const word = (value: string) => `0x${value.replace("0x", "").padStart(64, "0")}` as const;

/** Has the portal make the call of a withdrawal, as it does at the end, and write that it did. */
const finalised = (withdrawal: Withdrawal.Withdrawal) =>
  Effect.gen(function* () {
    const { portal, target, data, sender, hash } = withdrawal;
    // who the message is from, while it runs: the slot 50 of the portal
    const from = word("32");
    const before = yield* Eth.getStorageAt(portal, from, "latest");
    yield* Anvil.setStorageAt(portal, from, word(sender));
    yield* impersonating(mainnet, portal, { to: target, data });
    yield* Anvil.setStorageAt(portal, from, word(before));
    // the slot 51 holds the withdrawals that are over, by their hash
    const slot = Hash.keccak256(Bytes.fromDigits(hash + "33".padStart(64, "0"), 2));
    yield* Anvil.setStorageAt(portal, slot, word("1"));
    assert.isTrue(yield* OptimismPortal(portal).finalizedWithdrawals(hash));
  }).pipe(Transport.on(mainnet));

local(
  "a token that did not come out of a withdrawal is asked for again, and the status says it until then",
  Effect.gen(function* () {
    const token = yield* paired;
    const onEthereum = Transport.on(mainnet);
    const deposit = { token, remoteToken: CBETH, to: bob.address, amount: 300n };
    const [, sent] = yield* Tx.send([
      Erc20(token).approve(base.opStack.l1StandardBridge, 300n),
      Deposit.erc20(base, deposit),
    ]).pipe(onEthereum);
    const moved = { from: alice.address, to: bob.address, amount: 300n };
    assert.deepStrictEqual(Deposit.describe(base, sent!), [
      { _tag: "Token", token, remoteToken: CBETH, ...moved },
    ]);
    // the bridge of Base mints nothing here: the tokens to withdraw are written
    const started = yield* Effect.gen(function* () {
      const bridge = "0x4200000000000000000000000000000000000010" as Address.Address;
      yield* impersonating(base, bridge, {
        to: CBETH,
        data: `0x40c10f19${word(bob.address).slice(2)}${word("12c").slice(2)}`,
      });
      const send = (amount: bigint) =>
        Tx.send(Withdrawal.erc20({ token: CBETH, to: TO, amount })).pipe(Effect.provide(as(bob)));
      const receipts = [yield* send(100n), yield* send(200n)];
      return yield* Withdrawal.of(base, { logs: receipts.flatMap(({ logs }) => logs) });
    }).pipe(Transport.on(base));
    const [first, second] = started;
    assert.deepStrictEqual(Withdrawal.describe(first!), {
      _tag: "Token",
      token: CBETH,
      remoteToken: token,
      from: bob.address,
      to: TO,
      amount: 100n,
    });
    const balance = Erc20(token).balanceOf(TO).pipe(onEthereum);

    yield* finalised(first!);
    const given = yield* statusOf(first!);
    assert(given._tag === "Finalized");
    assert.notProperty(given, "undelivered");
    assert.strictEqual(yield* balance, 100n);

    // the token takes all the gas it is given, for a while: INVALID
    const code = yield* Eth.getCode(token, "latest").pipe(onEthereum);
    yield* Anvil.setCode(token, "0xfe").pipe(onEthereum);
    yield* finalised(second!);
    yield* Anvil.setCode(token, code).pipe(onEthereum);
    const failed = yield* statusOf(second!);
    assert(failed._tag === "Finalized" && failed.undelivered !== undefined);
    assert.strictEqual(failed.undelivered.messenger, second!.target);

    const { call, fields } = Withdrawal.retry(failed.undelivered);
    assert.deepStrictEqual(fields, { gas: 2n * second!.gasLimit });
    // with little gas the messenger succeeds, and nothing is given: why the gas is said
    const poor = yield* Tx.send(call, { fields: { gas: 200_000n } }).pipe(onEthereum);
    assert.strictEqual(poor.status, "success");
    assert.property(yield* statusOf(second!), "undelivered");
    // anyone asks, and the token goes to who it is for
    yield* Tx.send(call, { fields }).pipe(onEthereum, Effect.provide(as(bob)));
    assert.strictEqual(yield* balance, 300n);
    const over = yield* statusOf(second!);
    assert.strictEqual(over._tag, "Finalized");
    assert.notProperty(over, "undelivered");
  }),
);
