import { assert } from "@effect/vitest";
import { Cause, Console, DateTime, Effect, Exit, Fiber, Layer, Logger } from "effect";
import { TestClock } from "effect/testing";
import { base, mainnet } from "../../src/chains.ts";
import {
  type Address,
  Block,
  Call,
  Erc20,
  Ev,
  Signer,
  type Hash,
  Transport,
  TransportError,
  Tx,
} from "../../src/index.ts";
import { Deposit, OptimismPortal, Withdrawal } from "../../src/op-stack.ts";
import { Anvil, Eth } from "../../src/rpc.ts";
import {
  alice,
  as,
  at,
  bob,
  CBETH,
  local,
  paired,
  recorded,
  settled,
  statusOf,
} from "../op-stack/kit.ts";
import { type Request, through } from "../op-stack/requests.ts";
import * as Chain from "../harness/chain.ts";
import { programs } from "../harness/page.ts";

// The files of `guides/bridge`, taken from the page, over the real contracts of Ethereum. The days go
// by because the test moves the clock of the anvil.

type Program<A, E = { readonly _tag: string }> = Effect.Effect<
  A,
  E,
  Layer.Success<ReturnType<typeof Transport.chains>> | Signer.Signer | Signer.Sender
>;
interface Guide {
  readonly deposit: (to: Address.Address, value: bigint) => Program<void>;
  readonly depositToken: (
    to: Address.Address,
    amount: bigint,
  ) => Program<ReadonlyArray<Tx.Receipt>>;
  readonly start: (value: bigint) => Program<void>;
  readonly started: (hash: Hash.Hash, by?: Address.Address) => Program<Withdrawal.Withdrawal>;
  readonly next: (hash: Hash.Hash, by?: Address.Address) => Program<Withdrawal.Status>;
  readonly back: (what: string) => Program<void>;
  readonly sentence: (status: Withdrawal.Status) => string;
  readonly show: (hash: Hash.Hash, me: Address.Address) => Program<string>;
}

/** `back.ts` is given what is typed after its name, and is run by the test. */
const edited = (code: string) =>
  code
    .replace("const program = Effect.gen", "export const back = (what: string) => Effect.gen")
    .replace(/^.*process\.argv.*\n/m, "")
    .replace(/^await program[^]*/m, "");

const files = ["deposit.ts", "deposit-token.ts", "app.ts", "withdraw.ts", "back.ts", "show.ts"];
const guide = (edit: (code: string) => string) =>
  Effect.runPromise(Effect.scoped(programs<Guide>("guides/bridge", files, undefined, {}, edit)));
const { deposit, depositToken, start, started, next, back, sentence, show } = await guide(edited);

const DAY = 86_400n;

/** A withdrawal of Base that was recorded, by the transaction that started it. */
const ON_BASE = "0x71bf47148e05d48cc94e9ee70f3f382193390d469da86c4ec68a41ec96d74bdf" as Hash.Hash;
/** Who started it. */
const STARTER = "0xff77c0ed0b6b13a20446969107e5867abc46f53a" as Address.Address;

/** Runs a program and keeps what it prints in `lines`. */
const printing =
  (lines: Array<string>) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    Effect.provideService(program, Console.Console, {
      ...console,
      log: (line: string) => void lines.push(line),
    });

/** What a proved withdrawal waits for. */
const waitOf = (status: Withdrawal.Status) => {
  if (status._tag !== "ChallengePeriod") throw new Error(`The status is ${status._tag}`);
  return { proof: status.proof, until: BigInt(DateTime.toEpochMillis(status.until!)) / 1000n };
};

/** Whoever runs the chain settles the claim, and the days go by. */
const daysLater = (withdrawal: Withdrawal.Withdrawal) =>
  Effect.gen(function* () {
    const { proof, until } = waitOf(yield* statusOf(withdrawal));
    yield* settled(proof.game, 2, until - DAY);
    yield* at(waitOf(yield* statusOf(withdrawal)).until);
  });

/** How often the withdrawals of Base were proved and finalised, as Ethereum has it. */
const onChain = Effect.gen(function* () {
  const address = base.opStack.portal;
  const logs = yield* Eth.getLogs({ address, fromBlock: "earliest", toBlock: "latest" });
  return {
    proven: Ev.decode(OptimismPortal.WithdrawalProven, logs).length,
    finalized: Ev.decode(OptimismPortal.WithdrawalFinalized, logs).length,
  };
}).pipe(Transport.on(mainnet));

/** What a node that is away answers. */
const away = new TransportError.TransportError({
  reason: { _tag: "Timeout" },
  message: "No answer",
});

/**
 * Runs a program to its end. Its clock moves while it waits and asks nothing: minutes and pauses go
 * by at once, and no request takes too long. A block comes for what the program asked, twelve seconds of
 * its clock later. While it asks nothing none comes, since nobody would see it: ten minutes of a pause
 * are fifty blocks.
 */
const hurried = <A, E, R>(
  program: Effect.Effect<A, E, R>,
  hand: (request: Request) => Effect.Effect<any, Transport.Error>,
) =>
  Effect.gen(function* () {
    let asking = 0;
    let hasAsked = false;
    const counted = (request: Request) =>
      Effect.suspend(() => {
        asking += 1;
        hasAsked = true;
        return Effect.ensuring(
          hand(request),
          Effect.sync(() => (asking -= 1)),
        );
      });
    const fiber = yield* Effect.forkChild(program.pipe(through(counted)));
    while (fiber.pollUnsafe() === undefined) {
      // the program goes as far as it can: to its next request, or to its next wait
      yield* Effect.promise(() => new Promise((resolve) => setImmediate(resolve)));
      if (asking > 0) continue;
      if (hasAsked) {
        hasAsked = false;
        yield* Anvil.mine().pipe(Transport.on(mainnet));
      }
      yield* TestClock.adjust("12 seconds");
    }
    return yield* Fiber.join(fiber);
  }).pipe(
    Effect.provideService(Block.Interval, "12 seconds"),
    Effect.provide(TestClock.layer()),
  ) as Effect.Effect<A, E, R>;

/**
 * Runs a deposit while the two chains do what they do: blocks come, and Base takes what Ethereum
 * has five blocks deep. Gives what the program gave, and the hashes Base took.
 */
const carried = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fromBlock = yield* Eth.blockNumber().pipe(Transport.on(mainnet));
    const hashes: Array<Hash.Hash | undefined> = [];
    const fiber = yield* Effect.forkChild(program);
    while (fiber.pollUnsafe() === undefined) {
      const logs = yield* Effect.gen(function* () {
        yield* Anvil.mine();
        const toBlock = (yield* Eth.blockNumber()) - 5n;
        if (toBlock < fromBlock) return [];
        return yield* Eth.getLogs({ address: base.opStack.portal, fromBlock, toBlock });
      }).pipe(Transport.on(mainnet));
      for (const { hash, serialized } of Deposit.transactions(base, { logs })) {
        if (hashes.includes(hash)) continue;
        hashes.push(hash);
        yield* Eth.sendRawTransaction(serialized).pipe(Transport.on(base));
      }
      yield* Effect.sleep("10 millis");
    }
    return { given: yield* Fiber.join(fiber), hashes };
  });

/** Nobody has anything there yet. */
const friend = `0x${"d1".repeat(20)}` as Address.Address;

local(
  "the deposit: said once Ethereum has it, and once Base has it",
  Effect.gen(function* () {
    const lines: Array<string> = [];
    const { hashes } = yield* carried(deposit(friend, 10n ** 16n).pipe(printing(lines)));
    assert.lengthOf(hashes, 1);
    assert.lengthOf(lines, 2);
    assert.match(lines[0]!, /^Ethereum has it: 0x[0-9a-f]{64}$/);
    assert.strictEqual(lines[1], `Base has it: ${hashes[0]}`);
    assert.strictEqual(yield* Eth.getBalance(friend).pipe(Transport.on(base)), 10n ** 16n);
  }),
);

local(
  "the deposit of a token: allowed, sent, and there once Base has it",
  Effect.gen(function* () {
    yield* paired;
    const { given, hashes } = yield* carried(depositToken(friend, 40n));
    assert.deepStrictEqual(
      given.map(({ transactionHash }) => transactionHash),
      hashes,
    );
    const balance = yield* Erc20(CBETH).balanceOf(friend).pipe(Transport.on(base));
    assert.strictEqual(balance, 40n);
  }),
);

local(
  "the start of a withdrawal: its hash is said before it leaves, and gives it back",
  Effect.gen(function* () {
    const lines: Array<string> = [];
    // the node takes it, and the program dies before it hears so
    const dies = ({ method, ask }: Request) =>
      method === "eth_sendRawTransaction" ? Effect.andThen(ask, Effect.interrupt) : ask;
    const exit = yield* start(5n).pipe(through(dies), printing(lines), Effect.exit);
    assert.isTrue(Exit.isFailure(exit));
    assert.lengthOf(lines, 1);
    const [, hash] = /^Go on with: node back\.ts (0x[0-9a-f]{64})$/.exec(lines[0]!)!;
    const withdrawal = yield* started(hash as Hash.Hash);
    assert.strictEqual(withdrawal.value, 5n);
    assert.strictEqual(withdrawal.target, alice.address);
    // a transaction that started none ends the program
    const other = yield* Tx.send({ to: bob.address, value: 1n }).pipe(Transport.on(base));
    const failure = yield* Effect.flip(back(other.transactionHash));
    assert.strictEqual(failure._tag, "NotStarted");
  }),
);

recorded(
  "a withdrawal, one visit after the other: proved, waited for, finalised",
  Effect.gen(function* () {
    const withdrawal = yield* started(ON_BASE);
    assert.strictEqual(Withdrawal.describe(withdrawal).from, STARTER);
    assert.strictEqual(yield* show(ON_BASE, STARTER), "Prove your withdrawal");
    // of a transaction that several people share, each has their own
    assert.deepStrictEqual(yield* started(ON_BASE, STARTER), withdrawal);
    const others = yield* Effect.flip(started(ON_BASE, alice.address));
    assert.strictEqual(others._tag, "NotStarted");
    const { until, proof } = waitOf(yield* next(ON_BASE));
    assert.strictEqual(yield* show(ON_BASE, STARTER), sentence(yield* statusOf(withdrawal)));
    assert.match(yield* show(ON_BASE, STARTER), /^Ready to finish on /);
    // a turn too early: nothing is sent, and the wait is the same
    assert.strictEqual(waitOf(yield* next(ON_BASE)).until, until);

    // what the page says of Base: five days after the claim, which was made hours ago at most
    const now = yield* Call.timestamp.pipe(Transport.on(mainnet));
    assert.isAtLeast(Number(until - now), Number(4n * DAY));
    assert.isAtMost(Number(until - now), Number(5n * DAY + 60n));
    assert.strictEqual(proof.submitter, alice.address);

    yield* daysLater(withdrawal);
    const ready = yield* statusOf(withdrawal);
    assert.strictEqual(yield* show(ON_BASE, STARTER), "Finish your withdrawal");
    yield* next(ON_BASE);
    assert.strictEqual(yield* show(ON_BASE, STARTER), "Finished");
    // once more: nothing is sent
    yield* next(ON_BASE);
    assert.deepStrictEqual(yield* onChain, { proven: 1, finalized: 1 });
    // another run that saw the same status is refused before it signs
    assert(ready._tag === "ReadyToFinalize");
    const second = yield* Tx.send(Withdrawal.finalize(withdrawal, ready.proof)).pipe(
      Transport.on(mainnet),
      Effect.flip,
    );
    assert(second._tag === "TxReverted");
    assert.lengthOf(second.receipts, 0);
  }),
);

/**
 * Runs of `next` that die one request later each, until one ends. A program that starts again has a
 * signer that remembers nothing, and finds in a block what the one before sent.
 */
const dying = Effect.gen(function* () {
  let sent = 0;
  for (let last = 1; ; last++) {
    let asked = 0;
    const visit = next(ON_BASE).pipe(
      through(({ method, ask }) => {
        asked += 1;
        if (asked === last) return Effect.interrupt;
        if (method === "eth_sendRawTransaction") sent += 1;
        return ask;
      }),
      Effect.provide(Layer.fresh(as(alice))),
    );
    const exit = yield* Effect.exit(visit);
    yield* Chain.allMined.pipe(Transport.on(mainnet));
    if (Exit.isSuccess(exit)) return { status: exit.value, deaths: last - 1, sent };
    assert(Cause.hasInterruptsOnly(exit.cause), String(exit.cause));
  }
});

recorded(
  "a program that dies at any of its requests goes on from the hash, and sends each step once",
  Effect.gen(function* () {
    const proved = yield* dying;
    assert.strictEqual(proved.status._tag, "ChallengePeriod");
    assert.isAbove(proved.deaths, 10);
    assert.strictEqual(proved.sent, 1);
    yield* daysLater(yield* started(ON_BASE));
    const finished = yield* dying;
    assert.strictEqual(finished.status._tag, "Finalized");
    assert.isAbove(finished.deaths, 5);
    assert.strictEqual(finished.sent, 1);
    assert.deepStrictEqual(yield* onChain, { proven: 1, finalized: 1 });
  }),
);

recorded(
  "stopped before its proof is in a block, it proves twice: the wait starts over, and it is paid once",
  Effect.gen(function* () {
    const withdrawal = yield* started(ON_BASE);
    const on = Transport.on(mainnet);
    yield* Anvil.setAutomine(false).pipe(on);
    const dies = ({ method, ask }: Request) =>
      method === "eth_sendRawTransaction" ? Effect.andThen(ask, Effect.interrupt) : ask;
    const visit = next(ON_BASE).pipe(Effect.provide(Layer.fresh(as(alice))));
    for (const _ of [1, 2])
      assert.isTrue(Exit.isFailure(yield* Effect.exit(visit.pipe(through(dies)))));
    yield* Anvil.mine().pipe(on);
    yield* Anvil.setAutomine(true).pipe(on);
    assert.strictEqual((yield* visit)._tag, "ChallengePeriod");
    yield* daysLater(withdrawal);
    assert.strictEqual((yield* visit)._tag, "Finalized");
    assert.deepStrictEqual(yield* onChain, { proven: 2, finalized: 1 });
  }),
);

/** The lines of `back.ts`, without the warnings of its log. */
const quiet = Effect.provide(Logger.layer([]));

recorded(
  "back.ts asks again when a node is away, says what changed, and ends once it is paid",
  Effect.gen(function* () {
    const withdrawal = yield* started(ON_BASE);
    const lines: Array<string> = [];
    // no node answers for thirty turns, nor right after each send
    let silent = 30;
    let refused = 0;
    const hand = ({ method, ask }: Request) => {
      if (silent > 0) {
        silent -= 1;
        refused += 1;
        return Effect.fail(away);
      }
      if (method === "eth_sendRawTransaction") silent = 3;
      return ask;
    };
    const fiber = yield* Effect.forkChild(
      hurried(back(ON_BASE), hand).pipe(printing(lines), quiet),
    );
    // the days go by once it is proved, while the program goes on
    while (!lines.some((line) => line.startsWith("ChallengePeriod until 2")))
      yield* Effect.sleep("20 millis");
    yield* daysLater(withdrawal);
    yield* Fiber.join(fiber);
    assert.strictEqual(refused, 30 + 3 + 3);
    assert.strictEqual(lines[0], away.message);
    assert.strictEqual(lines.at(-1), "Finalized");
    assert.isTrue(
      lines.every((line, index) => line !== lines[index - 1]),
      lines.join("\n"),
    );
    assert.deepStrictEqual(yield* onChain, { proven: 1, finalized: 1 });
  }),
);

recorded(
  "a claim that fell: it is proved again with another one",
  Effect.gen(function* () {
    const withdrawal = yield* started(ON_BASE);
    const first = waitOf(yield* next(ON_BASE)).proof;
    yield* settled(first.game, 1, yield* Call.timestamp.pipe(Transport.on(mainnet)));
    assert.strictEqual(yield* show(ON_BASE, STARTER), "Prove your withdrawal again");
    const second = waitOf(yield* next(ON_BASE)).proof;
    assert.notStrictEqual(second.game, first.game);
    yield* daysLater(withdrawal);
    assert.strictEqual((yield* next(ON_BASE))._tag, "Finalized");
    assert.deepStrictEqual(yield* onChain, { proven: 2, finalized: 1 });
  }),
);

recorded(
  "back.ts ends when Base took the withdrawal back",
  Effect.gen(function* () {
    const undone = yield* Effect.promise(() =>
      guide((code) =>
        edited(code).replace(
          "Withdrawal.prove(withdrawal, status.games)",
          `Effect.fail(new Withdrawal.Undone({ withdrawal: hash, transaction: hash, without: 1n }))`,
        ),
      ),
    );
    const failure = yield* Effect.flip(undone.back(ON_BASE));
    assert.strictEqual(failure._tag, "WithdrawalUndone");
  }),
);
