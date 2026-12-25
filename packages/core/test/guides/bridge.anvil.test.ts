import { assert } from "@effect/vitest";
import { Cause, DateTime, Effect, Exit, Fiber, Layer, Logger } from "effect";
import { TestClock } from "effect/testing";
import { parseTransaction } from "viem";
import { afterAll, beforeAll, vi } from "vite-plus/test";
import { base, mainnet } from "../../src/chains.ts";
import {
  type Address,
  Block,
  Call,
  Erc20,
  Ev,
  Signer,
  type Hash,
  type Hex,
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
  proven,
  recorded,
  settled,
  started,
  statusOf,
} from "../op-stack/kit.ts";
import { type Request, through } from "../op-stack/requests.ts";
import { programs } from "../harness/page.ts";

// The files of `guides/bridge`, taken from the page, over the real contracts of Ethereum. The days go
// by because the test moves the clock of the anvil.

type Program<A, E = { readonly _tag: string }> = Effect.Effect<
  A,
  E,
  Layer.Success<ReturnType<typeof Transport.chains>> | Signer.Signer | Signer.Sender
>;
interface Guide {
  readonly deposit: (to: Address.Address, value: bigint) => Program<Hash.Hash | undefined>;
  readonly depositToken: (
    to: Address.Address,
    amount: bigint,
  ) => Program<ReadonlyArray<Tx.Receipt>>;
  readonly start: (value: bigint) => Program<void>;
  readonly stored: Program<Withdrawal.Withdrawal>;
  readonly next: (withdrawal: Withdrawal.Withdrawal) => Program<Withdrawal.Status>;
  readonly finish: Program<Withdrawal.Status | void>;
  readonly sentence: (status: Withdrawal.Status) => string;
  readonly show: (withdrawal: Withdrawal.Withdrawal) => Program<string>;
}
const { deposit, depositToken, start, stored, next, finish, sentence, show } =
  await Effect.runPromise(
    Effect.scoped(
      programs<Guide>("guides/bridge", [
        "deposit.ts",
        "deposit-token.ts",
        "withdraw.ts",
        "due.ts",
        "step.ts",
        "next.ts",
        "server.ts",
        "show.ts",
      ]),
    ),
  );

const DAY = 86_400n;

const rows = new Map<string, string>();
beforeAll(() => {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => rows.get(key) ?? null,
    setItem: (key: string, value: string) => void rows.set(key, value),
    removeItem: (key: string) => void rows.delete(key),
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

/** A withdrawal of Base that was recorded, by the transaction that started it. */
const ON_BASE = "0x71bf47148e05d48cc94e9ee70f3f382193390d469da86c4ec68a41ec96d74bdf" as Hash.Hash;

/** What `start` keeps, for that one alone. */
const keepFirst = Effect.sync(() => {
  rows.clear();
  const { address: from } = alice;
  const sent: Tx.Pending = { _tag: "Transactions", hashes: [ON_BASE], from, chainId: base.id };
  rows.set("withdrawal", Tx.toJson(sent));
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

/** The nonce of a transaction that was signed. */
const nonceOf = ({ params }: Request) =>
  parseTransaction((params as readonly [Hex.Hex])[0]).nonce ?? 0;

/** What a node that is away answers. */
const away = new TransportError.TransportError({
  reason: { _tag: "Timeout" },
  message: "No answer",
});

/**
 * Runs a program to its end. Its clock moves while it waits and asks nothing: minutes and pauses go
 * by at once, and no request takes too long. A block comes every twelve seconds of it, unless
 * `isHeld` says no.
 */
const hurried = <A, E, R>(
  program: Effect.Effect<A, E, R>,
  hand: (request: Request) => Effect.Effect<any, Transport.Error> = ({ ask }) => ask,
  isHeld: () => boolean = () => false,
) =>
  Effect.gen(function* () {
    let asking = 0;
    const counted = (request: Request) =>
      Effect.suspend(() => {
        asking += 1;
        return Effect.ensuring(
          hand(request),
          Effect.sync(() => (asking -= 1)),
        );
      });
    const fiber = yield* Effect.forkChild(program.pipe(through(counted)));
    while (fiber.pollUnsafe() === undefined) {
      yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 2)));
      if (asking > 0) continue;
      if (!isHeld()) yield* Anvil.mine().pipe(Transport.on(mainnet));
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
  "the deposit: sent on Ethereum, and there once Base has it",
  Effect.gen(function* () {
    const { given, hashes } = yield* carried(deposit(friend, 10n ** 16n));
    assert.deepStrictEqual(hashes, [given]);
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
  "the start of a withdrawal: what is stored gives it back, and nothing stored is a failure",
  Effect.gen(function* () {
    rows.clear();
    assert.strictEqual((yield* Effect.flip(stored))._tag, "NotStarted");
    yield* start(5n);
    const withdrawal = yield* stored;
    assert.strictEqual(withdrawal.value, 5n);
    assert.strictEqual(withdrawal.target, alice.address);
    // a transaction that started none
    const other = yield* Tx.submit({ to: bob.address, value: 1n }).pipe(Transport.on(base));
    rows.set("withdrawal", Tx.toJson(other));
    assert.strictEqual((yield* Effect.flip(stored))._tag, "NotStarted");
  }),
);

recorded(
  "a withdrawal, one visit after the other: proved, waited for, finalised",
  Effect.gen(function* () {
    yield* keepFirst;
    const withdrawal = yield* stored;
    assert.deepStrictEqual(withdrawal, yield* started(base, ON_BASE));
    const status = yield* statusOf(withdrawal);
    assert(status._tag === "ReadyToProve");
    assert.strictEqual(yield* show(withdrawal), "Prove your withdrawal");
    const { until, proof } = waitOf(yield* next(withdrawal));
    assert.strictEqual(yield* show(withdrawal), sentence(yield* statusOf(withdrawal)));
    assert.match(yield* show(withdrawal), /^Ready to finish on /);
    // a click too early: nothing is sent, and the wait is the same
    assert.strictEqual(waitOf(yield* next(withdrawal)).until, until);

    // what the page says of Base: five days after the claim, which was made hours ago at most
    const now = yield* Call.timestamp.pipe(Transport.on(mainnet));
    assert.isAtLeast(Number(until - now), Number(4n * DAY));
    assert.isAtMost(Number(until - now), Number(5n * DAY + 60n));
    assert.strictEqual(proof.submitter, alice.address);

    yield* daysLater(withdrawal);
    assert.strictEqual(yield* show(withdrawal), "Finish your withdrawal");
    yield* next(withdrawal);
    assert.strictEqual(yield* show(withdrawal), "Finished");
    // once more: nothing is sent
    yield* next(withdrawal);
    assert.deepStrictEqual(yield* onChain, { proven: 1, finalized: 1 });
    assert.deepStrictEqual([...rows.keys()], ["withdrawal"]);
  }),
);

recorded(
  "a program that dies at any of its requests goes on at the next visit, and sends each step once",
  Effect.gen(function* () {
    yield* keepFirst;
    const withdrawal = yield* started(base, ON_BASE);
    const { setAutomine, mine } = Anvil;
    // what is sent waits for a block, as it does on Ethereum
    yield* setAutomine(false).pipe(Transport.on(mainnet));
    /** Visits that die one request later each, until one ends. A block comes long after the send. */
    const visits = Effect.gen(function* () {
      let sent = 0;
      let since = 0;
      for (let last = 1; ; last++) {
        let asked = 0;
        const visit = Effect.flatMap(stored, next).pipe(
          through(({ method, ask }) => {
            asked += 1;
            if (asked === last) return Effect.interrupt;
            if (method === "eth_sendRawTransaction") sent += 1;
            return ask;
          }),
          // a program that starts again has a signer that remembers nothing
          Effect.provide(Layer.fresh(as(alice))),
        );
        const exit = yield* Effect.exit(visit);
        if (Exit.isSuccess(exit)) return { status: exit.value, deaths: last - 1, sent };
        assert(Cause.hasInterruptsOnly(exit.cause), String(exit.cause));
        if (sent > 0 && ++since === 8) yield* mine().pipe(Transport.on(mainnet));
      }
    });
    const proved = yield* visits;
    assert.strictEqual(proved.status._tag, "ChallengePeriod");
    assert.isAbove(proved.deaths, 15);
    assert.strictEqual(proved.sent, 1);
    assert.deepStrictEqual(yield* onChain, { proven: 1, finalized: 0 });
    yield* daysLater(withdrawal);
    const finished = yield* visits;
    assert.strictEqual(finished.status._tag, "Finalized");
    assert.isAbove(finished.deaths, 10);
    assert.strictEqual(finished.sent, 1);
    assert.deepStrictEqual(yield* onChain, { proven: 1, finalized: 1 });
  }),
);

recorded(
  "the server signs a step once, though its node is away as soon as it is sent",
  Effect.gen(function* () {
    yield* keepFirst;
    const withdrawal = yield* started(base, ON_BASE);
    yield* Anvil.setAutomine(false).pipe(Transport.on(mainnet));
    const signed: Array<number> = [];
    let silent = 0;
    let held = 0;
    const hand = (request: Request) => {
      if (silent > 0) {
        silent -= 1;
        return Effect.fail(away);
      }
      if (request.method !== "eth_sendRawTransaction") return request.ask;
      signed.push(nonceOf(request));
      // no answer to what is asked next, and no block for an hour: six turns of the server
      silent = 2;
      held = 300;
      return request.ask;
    };
    const server = hurried(finish, hand, () => held-- > 0).pipe(Effect.provide(Logger.layer([])));
    const fiber = yield* Effect.forkChild(server);
    // the days go by once it is proved, while the server goes on
    while ((yield* onChain).proven === 0) yield* Effect.sleep("20 millis");
    yield* daysLater(withdrawal);
    assert.strictEqual((yield* Fiber.join(fiber))?._tag, "Finalized");
    assert.lengthOf(new Set(signed), 2);
    assert.deepStrictEqual(yield* onChain, { proven: 1, finalized: 1 });
  }),
);

/** A proof that was sent and kept, and that no node has any more. */
const forgotten = Effect.gen(function* () {
  yield* keepFirst;
  const on = Transport.on(mainnet);
  yield* Anvil.setAutomine(false).pipe(on);
  let sent: number | undefined;
  const visit = Effect.flatMap(stored, next).pipe(
    through((request) => {
      if (sent !== undefined) return Effect.interrupt;
      if (request.method === "eth_sendRawTransaction") sent = nonceOf(request);
      return request.ask;
    }),
    Effect.provide(Layer.fresh(as(alice))),
  );
  assert.isTrue(Exit.isFailure(yield* Effect.exit(visit)));
  assert.lengthOf([...rows.keys()], 2);
  yield* Anvil.dropAllTransactions().pipe(on);
  yield* Anvil.setAutomine(true).pipe(on);
  return sent!;
});

/** A visit days later, by a program that remembers nothing. Gives the nonces it signed at. */
const visitAgain = Effect.gen(function* () {
  const signed: Array<number> = [];
  const status = yield* hurried(Effect.flatMap(stored, next), (request) => {
    if (request.method === "eth_sendRawTransaction") signed.push(nonceOf(request));
    return request.ask;
  }).pipe(Effect.provide(Layer.fresh(as(alice))));
  return { status, signed };
});

recorded(
  "a kept step that no node has any more is sent again at its nonce",
  Effect.gen(function* () {
    const nonce = yield* forgotten;
    const { status, signed } = yield* visitAgain;
    assert.strictEqual(status._tag, "ChallengePeriod");
    assert.deepStrictEqual(signed, [nonce]);
    assert.deepStrictEqual(yield* onChain, { proven: 1, finalized: 0 });
    assert.deepStrictEqual([...rows.keys()], ["withdrawal"]);
  }),
);

recorded(
  "a kept step that no node has any more is not waited for, once somebody else took it",
  Effect.gen(function* () {
    yield* forgotten;
    const withdrawal = yield* started(base, ON_BASE);
    const status = yield* statusOf(withdrawal);
    assert(status._tag === "ReadyToProve");
    yield* proven(withdrawal, status.games).pipe(Effect.provide(as(bob)));
    const again = yield* visitAgain;
    assert.strictEqual(waitOf(again.status).proof.submitter, bob.address);
    assert.deepStrictEqual(again.signed, []);
    // and the last step is sent as if nothing had been
    yield* daysLater(withdrawal);
    assert.strictEqual((yield* visitAgain).status._tag, "Finalized");
    assert.deepStrictEqual(yield* onChain, { proven: 1, finalized: 1 });
  }),
);

recorded(
  "the server ends with a failure when nothing was kept",
  Effect.gen(function* () {
    rows.clear();
    const failure = yield* Effect.flip(hurried(finish).pipe(Effect.provide(Logger.layer([]))));
    assert.strictEqual(failure._tag, "NotStarted");
  }),
);
