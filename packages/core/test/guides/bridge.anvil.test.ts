import { assert } from "@effect/vitest";
import { DateTime, Effect, Option } from "effect";
import { base, mainnet, optimism } from "../../src/chains.ts";
import { Abi, Call, Contract, Fn, Signer, Transport, Tx } from "../../src/index.ts";
import { Deposit, Withdrawal } from "../../src/op-stack.ts";
import { alice, at, local, recorded, started } from "../op-stack/kit.ts";

// The programs of `guides/bridge`, run as the page has them, over the real contracts of
// Ethereum. The days go by because the test moves the clock of the anvil.

const date = (at: DateTime.Utc) =>
  DateTime.formatLocal(at, { dateStyle: "medium", timeStyle: "short" });

/** `show.ts`. */
const sentence = (status: Withdrawal.Status): string => {
  switch (status._tag) {
    case "WaitingToProve":
      return status.until ? `Ready to prove on ${date(status.until)}` : "Not ready to prove yet";
    case "ReadyToProve":
      return "Prove your withdrawal";
    case "ChallengePeriod":
      return status.until ? `Ready to finish on ${date(status.until)}` : "On hold: no date yet";
    case "ReadyToFinalize":
      return "Finish your withdrawal";
    case "Paused":
      return "The bridge is paused. Come back later";
    case "Finalized":
      return "Finished";
  }
};

const show = (withdrawal: Withdrawal.Withdrawal) =>
  Effect.gen(function* () {
    return sentence(yield* Withdrawal.status(withdrawal));
  }).pipe(Transport.on(mainnet));

/** `next.ts`, with the L2 of the withdrawal in place of Base. */
const next = (withdrawal: Withdrawal.Withdrawal) =>
  Effect.gen(function* () {
    const status = yield* Withdrawal.status(withdrawal).pipe(Transport.on(mainnet));
    if (status._tag === "ReadyToProve") {
      // built from the node of the L2, sent on Ethereum
      const proof = yield* Withdrawal.prove(withdrawal, status.games).pipe(
        Transport.on(withdrawal.chainId),
      );
      yield* Tx.send(proof).pipe(Transport.on(mainnet));
    }
    if (status._tag === "ReadyToFinalize") {
      yield* Tx.send(Withdrawal.finalize(withdrawal, status.proof)).pipe(Transport.on(mainnet));
    }
  });

/** What a proved withdrawal waits for. */
const waitOf = (withdrawal: Withdrawal.Withdrawal) =>
  Effect.gen(function* () {
    const status = yield* Withdrawal.status(withdrawal).pipe(Transport.on(mainnet));
    if (status._tag !== "ChallengePeriod") throw new Error(`The status is ${status._tag}`);
    return status;
  });

/** What settles a dispute game. */
const Game = Contract.make({
  resolveClaim: Fn.nonpayable()("resolveClaim", { inputs: [Abi.uint256, Abi.uint256] }),
  resolve: Fn.nonpayable()("resolve", { inputs: [] }),
});

local(
  "the deposit: sent on Ethereum, with a hash for Base",
  Effect.gen(function* () {
    const me = yield* Signer.address;
    const sent = yield* Deposit.ether(base, { to: me, value: 10n ** 16n }).pipe(
      Tx.send,
      Transport.on(mainnet),
    );
    const deposits = Deposit.of(base, sent);
    assert.strictEqual(deposits.hashes.length, 1);
    assert.strictEqual(deposits.from, alice.address);
    assert.strictEqual(deposits.chainId, base.id);
  }),
);

local(
  "the start of a withdrawal: what is stored is read back as it was",
  Effect.gen(function* () {
    const me = yield* Signer.address;
    const receipt = yield* Tx.send(Withdrawal.ether({ to: me, value: 5n }));
    const [withdrawal] = yield* Withdrawal.of(base, receipt);
    const stored = Withdrawal.toJson(withdrawal!);
    assert.deepStrictEqual(Withdrawal.fromJson(stored), Option.some(withdrawal!));
  }).pipe(Transport.on(base)),
);

recorded(
  "a withdrawal, one visit after the other: proved, waited for, finalised",
  Effect.gen(function* () {
    const withdrawal = yield* started(
      optimism,
      "0x128b8201f0d7a3a8a76d97694ba83390364592ccedefdbe63da41ba72311bebd",
    );
    assert.strictEqual(yield* show(withdrawal), "Prove your withdrawal");
    yield* next(withdrawal);
    const { proof, until } = yield* waitOf(withdrawal);
    assert.strictEqual(yield* show(withdrawal), `Ready to finish on ${date(until!)}`);
    // a click too early: nothing is sent, and the wait is the same
    yield* next(withdrawal);
    assert.deepStrictEqual((yield* waitOf(withdrawal)).until, until);

    // what the page says of OP Mainnet: seven days after the proof
    const now = yield* Call.timestamp.pipe(Transport.on(mainnet));
    const moment = BigInt(DateTime.toEpochMillis(until!)) / 1000n;
    assert.isAtLeast(Number(moment - now), 7 * 86_400);
    assert.isAtMost(Number(moment - now), 7 * 86_400 + 60);

    // whoever runs the chain settles the game once its clock has run out, as anyone can: three
    // days and a half after it was made, some minutes before the proof
    yield* at(now + 302_400n - 120n);
    yield* Tx.send(Game(proof.game).resolveClaim(0n, 512n)).pipe(Transport.on(mainnet));
    yield* Tx.send(Game(proof.game).resolve()).pipe(Transport.on(mainnet));

    yield* at(moment);
    assert.strictEqual(yield* show(withdrawal), "Finish your withdrawal");
    yield* next(withdrawal);
    assert.strictEqual(yield* show(withdrawal), "Finished");
    // once more: nothing is sent
    yield* next(withdrawal);
  }),
);
