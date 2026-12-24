import { assert } from "@effect/vitest";
import { Effect } from "effect";
import { base, mainnet } from "../../src/chains.ts";
import {
  Abi,
  type Address,
  type Call,
  Contract,
  Erc20,
  Ev,
  Fn,
  Hash,
  type Hex,
  Transport,
  Tx,
} from "../../src/index.ts";
import * as Bytes from "../../src/crypto/bytes.ts";
import { Deposit, OptimismPortal, Withdrawal } from "../../src/op-stack.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import {
  alice,
  as,
  at,
  bob,
  CBETH,
  impersonating,
  local,
  paired,
  settled,
  START,
  statusOf,
} from "./kit.ts";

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

const DAY = 86_400n;

/** A claim that ended well, long enough ago for the portal to take a proof made with it. */
const settledGame = Effect.gen(function* () {
  const { blockNumber, timestamp, ...withdrawal } = yield* startedBy(
    Withdrawal.ether({ to: TO, value: VALUE }),
  );
  // the claims that were recorded are of blocks before those of this Base: as if started then
  const status = yield* statusOf({
    ...withdrawal,
    blockNumber: blockNumber - 24_000n,
    timestamp: timestamp - 48_000n,
  });
  assert(status._tag === "ReadyToProve");
  const game = status.games[0].address;
  yield* settled(game, 2, START + DAY);
  yield* at(START + 30n * DAY);
  return game;
});

/**
 * Finalises a withdrawal with the call an application sends: the portal checks it, makes the call
 * and says how it went. The proof alone is written, as the portal does when it takes one.
 */
const finalisedByPortal = (withdrawal: Withdrawal.Withdrawal, game: Address.Address) =>
  Effect.gen(function* () {
    const { portal, hash } = withdrawal;
    // the slot 57 holds the proofs, by withdrawal then by account: the game, and the time before it
    const proofs = Hash.keccak256(Bytes.fromDigits(hash + "39".padStart(64, "0"), 2));
    const slot = Hash.keccak256(Bytes.fromDigits(word(alice.address) + proofs.slice(2), 2));
    const proof = ((START + DAY) << 160n) | BigInt(game);
    yield* Anvil.setStorageAt(portal, slot, word(proof.toString(16)));
    return yield* Tx.send(Withdrawal.finalize(withdrawal, { submitter: alice.address }));
  }).pipe(Transport.on(mainnet));

/** What an application asks, as the page of `Withdrawal.finalize` has it. */
const arrived = (withdrawal: Withdrawal.Withdrawal, receipt: Tx.Receipt) =>
  Effect.gen(function* () {
    const status = yield* Withdrawal.status(withdrawal);
    if (status._tag === "Finalized" && status.undelivered) return false;
    return Ev.decode(OptimismPortal.WithdrawalFinalized, receipt.logs).some(
      ({ withdrawalHash, success }) => withdrawalHash === withdrawal.hash && success,
    );
  }).pipe(Transport.on(mainnet));

const OnL2 = Contract.make({
  bridgeETHTo: Fn.payable()("bridgeETHTo", { inputs: [Abi.address, Abi.uint32, Abi.bytes] }),
  sendMessage: Fn.payable()("sendMessage", { inputs: [Abi.address, Abi.bytes, Abi.uint32] }),
});
const bridge = OnL2("0x4200000000000000000000000000000000000010" as Address.Address);
const messenger = OnL2("0x4200000000000000000000000000000000000007" as Address.Address);

/** Reverts whatever it is asked, and takes no ether. */
const REFUSES: Hex.Hex = "0x5f5ffd";

const VALUE = 10n ** 15n;

/** The withdrawal a call starts on Base, for {@link VALUE} of ether. */
const startedBy = (call: Call.Write<unknown, never, "payable">) =>
  Effect.gen(function* () {
    const receipt = yield* call.pipe(Tx.value(VALUE), Tx.send);
    const [withdrawal] = yield* Withdrawal.of(base, receipt);
    return withdrawal!;
  }).pipe(Transport.on(base));

const etherOf = (address: Address.Address) =>
  Eth.getBalance(address, "latest").pipe(Transport.on(mainnet));

const refusing = (code: Hex.Hex) => Anvil.setCode(TO, code).pipe(Transport.on(mainnet));

local(
  "ether refused on Ethereum: over the bridge it is asked for again, sent directly nothing keeps it",
  Effect.gen(function* () {
    yield* Anvil.setBalance(base.opStack.portal, 10n ** 18n).pipe(Transport.on(mainnet));
    const game = yield* settledGame;
    const direct = Withdrawal.ether({ to: TO, value: VALUE });
    const bridged = bridge.bridgeETHTo(TO, 200_000, "0x");
    // one description for both: it does not say which one can be asked for again
    const moved = { _tag: "Ether", from: alice.address, to: TO, amount: VALUE } as const;

    for (const call of [direct, bridged]) {
      const withdrawal = yield* startedBy(call);
      assert.deepStrictEqual(Withdrawal.describe(withdrawal), moved);
      assert.isTrue(yield* arrived(withdrawal, yield* finalisedByPortal(withdrawal, game)));
    }
    assert.strictEqual(yield* etherOf(TO), 2n * VALUE);

    yield* refusing(REFUSES);
    const [lost, kept] = [yield* startedBy(direct), yield* startedBy(bridged)];
    assert.isFalse(yield* arrived(lost, yield* finalisedByPortal(lost, game)));
    assert.notProperty(yield* statusOf(lost), "undelivered");

    const receipt = yield* finalisedByPortal(kept, game);
    // the portal saw its call succeed: the messenger caught the failure
    assert.deepStrictEqual(
      Ev.decode(OptimismPortal.WithdrawalFinalized, receipt.logs).map(({ success }) => success),
      [true],
    );
    assert.isFalse(yield* arrived(kept, receipt));
    const status = yield* statusOf(kept);
    assert(status._tag === "Finalized" && status.undelivered !== undefined);
    yield* refusing("0x");
    const { call, fields } = Withdrawal.retry(status.undelivered);
    yield* Tx.send(call, { fields }).pipe(Transport.on(mainnet), Effect.provide(as(bob)));
    assert.strictEqual(yield* etherOf(TO), 3n * VALUE);
    assert.isTrue(yield* arrived(kept, receipt));
  }),
);

local(
  "a message to the portal or to the messenger itself is refused, and only the event tells",
  Effect.gen(function* () {
    yield* Anvil.setBalance(base.opStack.portal, 10n ** 18n).pipe(Transport.on(mainnet));
    const game = yield* settledGame;
    const { target } = yield* startedBy(messenger.sendMessage(TO, "0x", 200_000));
    for (const to of [base.opStack.portal, target]) {
      const withdrawal = yield* startedBy(messenger.sendMessage(to, "0x", 200_000));
      assert.isFalse(yield* arrived(withdrawal, yield* finalisedByPortal(withdrawal, game)));
      const status = yield* statusOf(withdrawal);
      assert.strictEqual(status._tag, "Finalized");
      assert.notProperty(status, "undelivered");
    }
  }),
);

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
